import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { ExtractedFile } from "./extract.js";
import type { Declaration, LanguageFacts, PhysicalRange, StaticReference } from "./language-facts.js";
import { anchor } from "./source-syntax.js";

type RustPath = { parts: string[]; binding?: string };
type RustModule = { scope: string[]; name: string; inline: boolean; uncertain: boolean; reference: StaticReference };
type RustImport = { scope: string[]; parts: string[]; uncertain: boolean; reference: StaticReference };
type RustFacts = LanguageFacts & {
  rust: { modules: RustModule[]; imports: RustImport[]; names: Map<string, PhysicalRange>; uncertain: boolean };
};
type RustPlacement = { path: string; crate: string; scope: string[]; directory: string; evidence: PhysicalRange[]; fileScope?: string[] };
const rootPattern = /^(?:.*\/src\/|src\/)?(?:lib|main)\.rs$/u;

const neutralAttributes = new Set([
  "allow", "warn", "deny", "forbid", "expect", "doc", "feature", "macro_use", "no_std",
  "no_main", "no_implicit_prelude", "recursion_limit", "type_length_limit", "repr",
]);
const neutralItemAttributes = new Set(["derive", "inline", "must_use", "deprecated", "non_exhaustive", "cold", "track_caller"]);

function isNeutralAttribute(tokens: Node[], namedItem: boolean, depth = 0): boolean {
  const [name, args] = tokens;
  if (name?.type !== "identifier") return false;
  if (neutralAttributes.has(name.text) || (namedItem && neutralItemAttributes.has(name.text))) {
    return tokens.length === 1 || (args?.type === "token_tree" && tokens.length === 2)
      || (args?.type === "=" && tokens.length === 3);
  }
  if (name.text !== "cfg_attr" || args?.type !== "token_tree" || tokens.length !== 2 || depth >= 16) return false;
  const fields: Node[][] = [[]];
  for (const token of args.children.slice(1, -1)) {
    if (token.type === ",") fields.push([]);
    else if (!token.type.endsWith("_comment")) fields.at(-1)!.push(token);
  }
  if (fields.at(-1)?.length === 0) fields.pop();
  // The condition is immaterial to module lookup when every enabled attribute is neutral.
  return fields.length > 1 && fields[0].length > 0
    && fields.slice(1).every((meta) => isNeutralAttribute(meta, namedItem, depth + 1));
}

function hasOpaqueAttribute(attribute: Node, namedItem = false) {
  return !isNeutralAttribute((attribute.firstNamedChild?.children ?? [])
    .filter((token) => !token.type.endsWith("_comment")), namedItem);
}

function rustName(node: Node | null | undefined) {
  if (!node || !["type_identifier", "identifier", "crate", "self", "super"].includes(node.type)) return null;
  return node.text.replace(/^r#/u, "");
}

function rustPath(node: Node | null, depth = 0): string[] | null {
  if (!node || depth >= 32) return null;
  const name = rustName(node);
  if (name) return [name];
  if (node.type !== "scoped_identifier") return null;
  const left = rustPath(node.childForFieldName("path"), depth + 1);
  const right = rustName(node.childForFieldName("name"));
  return left && right ? [...left, right] : null;
}

function rustUsePaths(argument: Node, prefix: string[] = [], depth = 0): RustPath[] {
  if (depth >= 32) return [{ parts: [...prefix, "*"] }];
  if (argument.type === "use_list") {
    return argument.namedChildren.flatMap((item) => rustUsePaths(item, prefix, depth + 1));
  }
  if (argument.type === "scoped_use_list") {
    const path = rustPath(argument.childForFieldName("path"));
    const list = argument.childForFieldName("list");
    return path && list ? rustUsePaths(list, [...prefix, ...path], depth + 1) : [];
  }
  if (argument.type === "use_wildcard") {
    return [{ parts: [...prefix, ...(rustPath(argument.firstNamedChild) ?? []), "*"] }];
  }
  const alias = argument.type === "use_as_clause";
  const direct = rustPath(alias ? argument.childForFieldName("path") : argument);
  if (!direct) return [];
  const parts = prefix.length && direct.length === 1 && direct[0] === "self" ? prefix : [...prefix, ...direct];
  const binding = alias ? rustName(argument.childForFieldName("alias")) : parts.at(-1);
  return [{ parts, binding: binding && !["_", "crate", "self", "super"].includes(binding) ? binding : undefined }];
}

const declarationsByType = new Map<string, Declaration["kind"]>([
  ["function_item", "function"], ["struct_item", "class"], ["enum_item", "class"], ["trait_item", "class"],
  ["impl_item", "class"],
]);
const namedItems = new Set(["function_item", "struct_item", "enum_item", "trait_item", "const_item", "static_item",
  "type_item"]);

export function readRustSource(root: Node, path: string): RustFacts {
  const declarations: Declaration[] = [];
  const references: StaticReference[] = [];
  const modules: RustModule[] = [];
  const imports: RustImport[] = [];
  const names = new Map<string, PhysicalRange>();
  const uncertain = root.namedChildren.some(node => node.type === "inner_attribute_item" && hasOpaqueAttribute(node));

  function recordName(scope: string[], name: string, item: Node, first = item) {
    const key = [...scope, name].join("::");
    if (!names.has(key)) names.set(key, { path, startLine: anchor(first).line, endLine: anchor(item).endLine });
  }

  function readUse(item: Node, scope: string[], uncertain: boolean) {
    const argument = item.childForFieldName("argument");
    if (!argument) return;
    for (const { parts, binding } of rustUsePaths(argument)) {
      if (!parts.length) continue;
      if (binding && !uncertain) recordName(scope, binding, item);
      const name = parts.join("::");
      const reference: StaticReference = { ...anchor(item), kind: "imports", label: "Импортирует Rust " + name,
        reference: name, target: null };
      imports.push({ scope, parts, uncertain, reference });
      references.push(reference);
    }
  }

  function readItems(body: Node, scope: string[], inherited: boolean) {
    let attributes: Node[] = [];
    let macroExport: Node | undefined;
    for (const item of body.namedChildren) {
      if (item.type === "line_comment" || item.type === "block_comment") continue;
      if (item.type === "attribute_item") {
        if (/^macro_export(?:\s*\(\s*local_inner_macros\s*\))?$/u.test(item.firstNamedChild?.text ?? "")) macroExport = item;
        else attributes.push(item);
        continue;
      }
      const exported = item.type === "macro_definition" ? macroExport : undefined;
      const namedItem = namedItems.has(item.type);
      const uncertain = inherited || attributes.some(attribute => hasOpaqueAttribute(attribute, namedItem)) || (!!macroExport && !exported);
      attributes = [];
      macroExport = undefined;
      const name = rustName(item.childForFieldName("name"));
      if (item.type === "mod_item" && name) {
        const inlineBody = item.childForFieldName("body");
        const reference: StaticReference = { ...anchor(item), kind: "imports",
          label: "Подключает Rust-модуль " + name, reference: name, target: null };
        modules.push({ scope, name, inline: !!inlineBody, uncertain, reference });
        if (inlineBody) readItems(inlineBody, [...scope, name], uncertain);
        else references.push(reference);
      } else if (item.type === "use_declaration") {
        readUse(item, scope, uncertain);
      } else {
        if (name && !uncertain && namedItem) recordName(scope, name, item);
        if (name && !uncertain && exported && rootPattern.test(path)) recordName([], name, item, exported);
        const kind = declarationsByType.get(item.type);
        const implName = item.type === "impl_item" ? item.childForFieldName("type")?.text : undefined;
        const display = implName ? "impl " + implName.slice(0, 160) : name;
        if (display && kind && !scope.length) declarations.push({ ...anchor(item), name: display, kind });
        for (const nested of item.descendantsOfType("use_declaration")) readUse(nested, scope, true);
      }
    }
  }
  readItems(root, [], uncertain);
  return { declarations, references, rust: { modules, imports, names, uncertain } };
}

function add<K, T>(index: Map<K, T[]>, key: K, value: T) {
  const group = index.get(key);
  if (group) group.push(value);
  else index.set(key, [value]);
}

export function resolveRustImports(extracted: readonly ExtractedFile[]) {
  const files = new Map<string, RustFacts>();
  const paths = new Set(extracted.map(({ coverage }) => coverage.path));
  for (const { coverage, languageFacts } of extracted) {
    if (languageFacts && "rust" in languageFacts) files.set(coverage.path, languageFacts as RustFacts);
  }
  const placements = new Map<string, RustPlacement[]>();
  const index = new Map<string, RustPlacement[]>();
  const moduleTargets = new Map<RustModule, (RustPlacement | "ambiguous" | "unresolved")[]>();
  const key = (crate: string, scope: string[]) => crate + ":" + scope.join("::");

  function place(placement: RustPlacement) {
    const { crate, path, scope, directory, evidence } = placement;
    add(placements, path, placement);
    add(index, key(crate, scope), placement);
    const modules = files.get(path)?.rust.modules ?? [];
    const names = new Map<string, RustModule[]>();
    for (const module of modules) add(names, key(crate, [...module.scope, module.name]), module);
    for (const module of modules) {
      const qualified = [...scope, ...module.scope, module.name];
      const base = posix.join(directory, ...module.scope, module.name);
      const candidates = [base + ".rs", posix.join(base, "mod.rs")].filter(candidate => paths.has(candidate) && candidate !== path);
      const ambiguous = names.get(key(crate, [...module.scope, module.name]))!.length > 1
        || (!module.inline && candidates.length > 1);
      if (module.uncertain || ambiguous || (!module.inline && !candidates.length)) {
        add(moduleTargets, module, ambiguous ? "ambiguous" : "unresolved");
        add(index, key(crate, qualified), { crate, path: "", scope: qualified, directory: base, evidence: [] });
        continue;
      }
      const target = { crate, path: module.inline ? path : candidates[0], scope: qualified, directory: base,
        evidence: [...evidence, { path, startLine: module.reference.line, endLine: module.reference.endLine }] };
      if (module.inline) {
        add(index, key(crate, qualified), { ...target, fileScope: [...module.scope, module.name] });
        continue;
      }
      add(moduleTargets, module, target);
      place(target);
    }
  }

  for (const [path, { rust }] of files) {
    if (rootPattern.test(path) && !rust.uncertain) {
      place({ path, crate: path, scope: [], directory: posix.dirname(path), evidence: [] });
    }
  }
  // The directory of mod.rs is known even if the crate root is absent from the archive.
  for (const path of files.keys()) {
    if (!placements.has(path) && posix.basename(path) === "mod.rs") {
      place({ path, crate: path, scope: [], directory: posix.dirname(path), evidence: [] });
    }
  }

  for (const [path, { rust }] of files) {
    const owners = placements.get(path) ?? [];
    for (const module of rust.modules) {
      if (module.inline) continue;
      const targets = moduleTargets.get(module) ?? [];
      const known = targets.filter((target): target is RustPlacement => typeof target !== "string");
      const names = new Set(known.map(target => target.path));
      if (known.length === targets.length && names.size === 1) {
        module.reference.target = { kind: "files", paths: [...names] };
        module.reference.evidence = known.flatMap(target => target.evidence.slice(0, -1));
      } else {
        module.reference.reason = module.uncertain ? "Основание пути или атрибут модуля не установлены"
          : targets.includes("ambiguous") || names.size > 1 ? "В снимке несколько возможных файлов"
            : "Файл модуля Rust не установлен однозначно";
      }
    }

    for (const entry of rust.imports) {
      const [first, ...rest] = entry.parts;
      const { reference } = entry;
      const relative = first === "self" || first === "super";
      const localRoot = first === "crate" || relative;
      const mightBeLocal = rust.modules.some(module => module.name === first)
        || owners.some(owner => index.has(key(owner.crate, [first])));
      if (!localRoot && !mightBeLocal) {
        reference.external = true;
        continue;
      }
      const targets = owners.map(owner => {
        if (entry.uncertain || (first === "crate" && !rootPattern.test(owner.crate))
          || (!localRoot && owner.scope.length)) return undefined;
        const scope = [...owner.scope, ...entry.scope];
        if (first === "super" && !scope.length) return undefined;
        const prefix = first === "self" ? scope : first === "super" ? scope.slice(0, -1) : [];
        const qualified = [...prefix, ...(localRoot ? rest : entry.parts)];
        const exact = index.get(key(owner.crate, qualified));
        if (!exact && (first === "crate" || first === "super") && rest.length === 1 && rest[0] !== "*") {
          const candidates = index.get(key(owner.crate, prefix));
          const target = candidates?.length === 1 ? candidates[0] : undefined;
          if (!target?.path || target.path === path) return undefined;
          const name = [...(target.fileScope ?? []), rest[0]].join("::");
          const evidence = files.get(target.path)?.rust.names.get(name);
          return evidence ? { ...target, evidence: [...target.evidence, evidence] } : undefined;
        }
        const container = qualified.length > 1 ? index.get(key(owner.crate, qualified.slice(0, -1))) : undefined;
        const candidates = exact ?? container;
        return candidates?.length === 1 && candidates[0].path ? candidates[0] : undefined;
      });
      const names = new Set(targets.map(target => target?.path));
      if (!names.has(undefined) && names.size === 1) {
        reference.target = { kind: "files", paths: [targets[0]!.path] };
        reference.evidence = targets.flatMap(target => target!.evidence);
      } else {
        reference.reason = entry.uncertain ? "Условие или область use Rust не установлены"
          : "Корень crate или файл модуля Rust не установлен однозначно";
      }
    }
  }
}
