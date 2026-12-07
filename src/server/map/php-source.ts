import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { Declaration, LanguageFacts, PhysicalRange, StaticReference } from "./language-facts.js";
import { anchor } from "./source-syntax.js";

type Sources = ReadonlyMap<string, { text: string | null }>;
type Composer = { path: string; psr4: Record<string, unknown>; devPsr4: Record<string, unknown>;
  locations: Map<string, PhysicalRange> };
const composerProfiles = new WeakMap<Sources, Map<string, Composer | null>>();
const typeNames = new Set(["class_declaration", "interface_declaration", "trait_declaration", "enum_declaration"]);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseComposer(path: string, text: string | null): Composer | null {
  if (!text) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  const root = record(value);
  if (!root) return null;
  const autoload = record(root.autoload);
  const dev = record(root["autoload-dev"]);
  const psr4 = record(autoload?.["psr-4"]);
  const devPsr4 = record(dev?.["psr-4"]);
  if ((autoload && Object.hasOwn(autoload, "psr-4") && !psr4)
    || (dev && Object.hasOwn(dev, "psr-4") && !devPsr4)) return null;
  return { path, psr4: psr4 ?? {}, devPsr4: devPsr4 ?? {}, locations: mappingRanges(path, text) };
}

function composerFor(path: string, sources: Sources): Composer | null | undefined {
  let profiles = composerProfiles.get(sources);
  if (!profiles) {
    profiles = new Map();
    composerProfiles.set(sources, profiles);
  }
  for (let directory = posix.dirname(path); ; directory = posix.dirname(directory)) {
    const config = posix.join(directory, "composer.json");
    const source = sources.get(config);
    if (source) {
      if (!profiles.has(config)) profiles.set(config, parseComposer(config, source.text));
      return profiles.get(config);
    }
    if (directory === ".") return undefined;
  }
}

function typeKey(path: string, name: string) {
  return JSON.stringify(["php-type", path, name]);
}

const mappingKey = (section: string, prefix: string, directory: string) => JSON.stringify([section, prefix, directory]);

function mappingRanges(path: string, text: string) {
  const locations = new Map<string, PhysicalRange>();
  const scopes: { key: string; array: boolean }[] = [];
  let key = "", keyLine = 1, line = 1, offset = 0;
  // JSON.parse has already validated the document. Track scopes only to locate PSR-4 string values.
  for (const token of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}\[\]]/gu)) {
    line += text.slice(offset, token.index).split("\n").length - 1;
    offset = token.index;
    if (token[1]) {
      if (token[2]) {
        key = JSON.parse(token[1]) as string;
        keyLine = line;
        continue;
      }
      const section = scopes[1]?.key;
      const array = scopes[3];
      if ((section === "autoload" || section === "autoload-dev") && scopes[2]?.key === "psr-4"
        && (scopes.length === 3 || (scopes.length === 4 && array.array))) {
        const directory = JSON.parse(token[1]) as string;
        locations.set(mappingKey(section, array?.key ?? key, directory),
          { path, startLine: array ? line : keyLine, endLine: line });
      }
    } else if (token[0] === "{" || token[0] === "[") {
      scopes.push({ key, array: token[0] === "[" });
    } else {
      scopes.pop();
    }
    key = "";
  }
  return locations;
}

function resolvePhpImport(name: string, config: Composer | null | undefined, sources: Sources): Pick<StaticReference, "target" | "external" | "evidence" | "reason"> {
  const unknown = { target: null, reason: "Привязка типа PHP по PSR-4 неоднозначна или не подтверждена" };
  if (config === null || name.length > 512 || !/^[A-Za-z_]\w*(?:\\[A-Za-z_]\w*)*$/u.test(name)) return unknown;
  if (!config) return { target: null, external: true };
  const prefixes = ["", ...[...name.matchAll(/\\/gu)].map(match => name.slice(0, match.index + 1))];
  const mappings = [["autoload", config.psr4], ["autoload-dev", config.devPsr4]] as const;
  const prefix = prefixes.findLast(candidate => mappings.some(([, map]) => Object.hasOwn(map, candidate)));
  if (prefix === undefined) return { target: null, external: true };
  const relative = name.slice(prefix.length).replaceAll("\\", "/") + ".php";
  const candidates = new Map<string, string>();
  for (const [section, map] of mappings) {
    if (!Object.hasOwn(map, prefix)) continue;
    const directories = Array.isArray(map[prefix]) ? map[prefix] as unknown[] : [map[prefix]];
    for (const directory of directories) {
      if (typeof directory !== "string" || directory.length > 512 || directory.startsWith("/")
        || /[^\w./-]/u.test(directory) || directory.split("/").includes("..")) return unknown;
      const path = posix.join(posix.dirname(config.path), directory, relative);
      if (sources.has(path) && !candidates.has(path)) candidates.set(path, mappingKey(section, prefix, directory));
    }
  }
  if (!candidates.size) return { target: null, reason: "Локальный файл PHP по PSR-4 отсутствует в снимке" };
  if (candidates.size > 1) return { target: null, reason: "В снимке несколько файлов PHP по PSR-4" };
  const [[path, key]] = candidates;
  const evidence = config.locations.get(key);
  if (!evidence) return unknown;
  return { target: { kind: "declaration", key: typeKey(path, name), asFile: true }, evidence: [evidence],
    reason: "Локальный тип PHP по PSR-4 не подтверждён" };
}

export function readPhpFacts(root: Node, path: string, sources: Sources): LanguageFacts {
  const declarations: Declaration[] = [];
  const references: StaticReference[] = [];
  const composer = composerFor(path, sources);

  function readScope(scope: Node, namespace = "") {
    for (const node of scope.namedChildren) {
      if (node.type === "namespace_definition") {
        const name = node.childForFieldName("name");
        const prefix = name ? name.text + "\\" : "";
        const body = node.childForFieldName("body");
        if (body) readScope(body, prefix);
        else namespace = prefix;
      } else if (node.type === "namespace_use_declaration") {
        if (node.childForFieldName("type")) continue;
        const group = node.childForFieldName("body");
        const prefix = group ? (node.firstNamedChild?.text.replace(/^\\/u, "") ?? "") + "\\" : "";
        for (const clause of (group ?? node).namedChildren.filter(child => child.type === "namespace_use_clause")) {
          if (clause.childForFieldName("type")) continue;
          const name = clause.firstNamedChild?.text.replace(/^\\/u, "");
          if (!name) continue;
          const qualified = prefix + name;
          references.push({ ...anchor(clause), kind: "imports", label: "Импортирует " + qualified,
            reference: qualified, ...resolvePhpImport(qualified, composer, sources) });
        }
      } else if (typeNames.has(node.type) || node.type === "function_definition") {
        const name = node.childForFieldName("name");
        if (!name) continue;
        const qualified = namespace + name.text;
        const declaration = typeNames.has(node.type)
          ? { kind: "class" as const, key: typeKey(path, qualified) }
          : { kind: "function" as const };
        declarations.push({ ...anchor(node), ...declaration, name: qualified });
      }
    }
  }

  readScope(root);
  return { declarations, references };
}
