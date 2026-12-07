import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { Syntax } from "../../domain/languages.js";
import type { SourceFile } from "./extract.js";
import type { Declaration, LanguageFacts, PhysicalRange, StaticReference } from "./language-facts.js";
import { anchor, literal } from "./source-syntax.js";

type Sources = ReadonlyMap<string, SourceFile>;
type Resolution = { path: string | null; evidence?: PhysicalRange[]; reason?: string };
type JsonObject = Record<string, unknown>;
type JsonConfig = { text: string; value: JsonObject; keys?: Map<string, number[]> };
const compilerOptions = ["baseUrl", "paths", "moduleResolution", "module", "target", "moduleSuffixes", "rootDirs"] as const;
type CompilerOption = { value: unknown; file: SourceFile; json: JsonConfig; offset: number };
type TypeScriptConfig = { options: Map<typeof compilerOptions[number], CompilerOption>; external: boolean };

const commonJsCondition = { scope: "JavaScript · окружение модуля", profiles: ["CommonJS"] };
const commonJsExtensions = [".js", ".json", ".node"];
const typeScriptExtensions = [".ts", ".tsx", ".d.ts", ".js", ".jsx"];
const scriptExtensions = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"];
const relativeSpecifier = /^\.\.?(?:\/|$)/u;
const packageSpecifier = /^(?:node:[\w/-]+|(?:@[\w.-]+\/)?[\w][\w.-]*(?:\/[\w.-]+)*)$/u;
const unsafePath = /[\\?#\u0000-\u0020]/u;
const parsedConfigs = new WeakMap<SourceFile, JsonConfig | null>();
const parsedTypeScriptConfigs = new WeakMap<SourceFile, JsonConfig | null>();
const wrapperNames = new Set(["require", "module", "exports", "__dirname", "__filename"]);
const unknownTypeScript: Resolution = { path: null, reason: "Конфигурация TypeScript не установлена однозначно" };

export function readScriptModules(root: Node, path: string, language: Syntax, sources: Sources): LanguageFacts {
  const declarations: Declaration[] = [];
  const references: StaticReference[] = [];
  const configFile = language === "javascript" ? undefined : nearestConfig(path, "tsconfig.json", sources);
  const config = configFile && readTypeScriptConfig(configFile, sources);
  let moduleSyntax = false;
  for (const statement of root.namedChildren) {
    if (statement.type === "import_statement" || statement.type === "export_statement") {
      moduleSyntax = true;
      const source = statement.childForFieldName("source");
      const reference = literal(source);
      if (source && reference === null) {
        references.push({ ...anchor(statement), kind: "imports", label: "Спецификатор не установлен", target: null });
      } else if (reference !== null) {
        const relative = relativeSpecifier.test(reference);
        const resolution = configFile && !unsafePath.test(reference) && !reference.startsWith("/")
          ? relative ? resolveTypeScriptRelative(path, reference, config, sources)
            : config ? resolvePaths(path, reference, config, sources) : unconfirmedTypeScript(reference)
          : undefined;
        const clause = statement.namedChildren.find(node => node.type === "export_clause" || node.type === "import_clause");
        const specifiers = clause?.descendantsOfType(["export_specifier", "import_specifier"]) ?? [];
        const hasType = (node: Node) => node.children.some(child => child.type === "type");
        const typeOnly = hasType(statement) || specifiers.length > 0 && specifiers.every(hasType);
        const reexport = statement.type === "export_statement";
        const paths = resolution ? (resolution.path ? [resolution.path] : []) : scriptTargets(path, reference, language, sources);
        references.push({
          ...anchor(statement), kind: "imports", reference,
          label: (reexport ? "Реэкспортирует " : "Импортирует ") + (typeOnly ? "типы " : "") + reference,
          target: { kind: "files", paths },
          external: !relative && !resolution && !reference.startsWith("/") && !unsafePath.test(reference),
          evidence: resolution?.evidence, reason: resolution?.reason,
        });
      }
    }
    const node = statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement;
    if (!node) continue;
    if (["class_declaration", "abstract_class_declaration", "function_declaration", "generator_function_declaration"].includes(node.type)) {
      const name = node.childForFieldName("name");
      if (name) declarations.push({ ...anchor(node), kind: node.type.includes("class") ? "class" : "function", name: name.text });
    }
    if (node.type !== "lexical_declaration" || node.firstChild?.type !== "const") continue;
    for (const variable of node.namedChildren.filter(item => item.type === "variable_declarator")) {
      const name = variable.childForFieldName("name");
      const value = variable.childForFieldName("value");
      if (name?.type === "identifier" && value && ["arrow_function", "function_expression", "generator_function"].includes(value.type)) {
        declarations.push({ ...anchor(variable), name: name.text, kind: "function" });
      }
    }
  }
  if (language === "javascript" && !moduleSyntax) references.push(...commonJsReferences(root, path, sources));
  return { declarations, references };
}

function scriptTargets(path: string, reference: string, language: Syntax, sources: Sources) {
  const stem = relativeSpecifier.test(reference) ? localPath(posix.dirname(path), reference) : null;
  if (!stem) return [];
  if (sources.has(stem)) return [stem];
  if (!posix.extname(stem)) return scriptExtensions.flatMap(ext => [stem + ext, stem + "/index" + ext]);
  if ((language === "typescript" || language === "tsx") && stem.endsWith(".js")) {
    return [stem.slice(0, -3) + ".ts", stem.slice(0, -3) + ".tsx"];
  }
  return [];
}

function commonJsReferences(root: Node, path: string, sources: Sources): StaticReference[] {
  const context = commonJsContext(path, sources);
  if (!context) return [];
  function isWrapperName(name: string) {
    return wrapperNames.has(name) || name.includes("\\");
  }
  const invalidWrapper = root.namedChildren.some(statement =>
    statement.type === "lexical_declaration" && statement.namedChildren.some(item => {
      const name = item.childForFieldName("name");
      return name && (isWrapperName(name.text) || name.descendantsOfType("identifier").some(id => isWrapperName(id.text)));
    }) || statement.type === "class_declaration" && isWrapperName(statement.childForFieldName("name")?.text ?? ""));
  // A local binding can replace the wrapper's require, even before its declaration.
  const shadowed = root.descendantsOfType([
    "variable_declarator", "function_declaration", "class_declaration", "formal_parameters",
    "required_parameter", "arrow_function", "catch_clause", "assignment_expression",
  ]).some(node => {
    const binding = node.childForFieldName("name") ?? node.childForFieldName("parameter") ?? node.childForFieldName("left")
      ?? (node.type === "formal_parameters" ? node : null);
    const mayBindRequire = (name: string) => name === "require" || name.includes("\\");
    return binding && (mayBindRequire(binding.text) && binding.type === "identifier"
      || binding.descendantsOfType(["identifier", "shorthand_property_identifier_pattern"]).some(item => mayBindRequire(item.text)));
  });
  const esmSyntax = root.descendantsOfType(["meta_property", "await_expression"]).some(node =>
    node.type === "meta_property" && node.firstChild?.type === "import" || node.type === "await_expression" && !inFunction(node));
  if (invalidWrapper || shadowed || esmSyntax) return [];
  return root.descendantsOfType("call_expression").flatMap(call => {
    const callee = call.childForFieldName("function");
    if (callee?.type !== "identifier" || callee.text !== "require" || call.children.some(child => child.type === "optional_chain")) return [];
    const args = call.childForFieldName("arguments")?.namedChildren.filter(child => !child.isExtra) ?? [];
    const reference = args.length === 1 ? literal(args[0]) : null;
    const external = reference !== null && !relativeSpecifier.test(reference) && !reference.startsWith("/") && !unsafePath.test(reference);
    const resolved = reference !== null && !external ? resolveCommonJs(path, reference, sources) : undefined;
    return [{
      ...anchor(reference === null ? call : args[0]), kind: "imports", reference: reference ?? undefined,
      label: reference === null ? "Вычисляемый путь require" : "Импортирует " + reference,
      external, target: resolved?.path ? { kind: "files", paths: [resolved.path] } : null,
      condition: commonJsCondition, evidence: [...context, ...resolved?.evidence ?? []], reason: resolved?.reason,
    }];
  });
}


function commonJsContext(path: string, sources: Sources): PhysicalRange[] | null {
  if (path.endsWith(".cjs")) return [];
  return path.endsWith(".js") ? commonJsPackage(path, sources) : null;
}

function commonJsPackage(path: string, sources: Sources, defaultToCommonJs = false): PhysicalRange[] | null {
  const config = nearestConfig(path, "package.json", sources);
  if (!config) return defaultToCommonJs ? [] : null;
  const json = readJson(config);
  if (!json) return null;
  const format = json.value.type;
  if (format === undefined) {
    const start = json.text.search(/\S/u);
    return [physicalRange(config, start, json.text.trimEnd().length)];
  }
  const entries = jsonKeys(json, "type");
  return format === "commonjs" && entries.length === 1
    ? [physicalRange(config, entries[0], valueEnd(json.text, entries[0]))] : null;
}

function resolveCommonJs(importer: string, reference: string, sources: Sources): Resolution {
  if (!relativeSpecifier.test(reference) || unsafePath.test(reference)) {
    return { path: null, reason: "Внешний или неподдержанный спецификатор CommonJS" };
  }
  const stem = localPath(posix.dirname(importer), reference);
  if (!stem) return { path: null, reason: "Путь CommonJS выходит за границу снимка" };
  const useFile = (name: string) => [name, ...commonJsExtensions.map(ext => name + ext)].find(path => sources.has(path));
  const useIndex = (name: string) => commonJsExtensions.map(ext => posix.join(name, "index" + ext)).find(path => sources.has(path));
  const directoryRequest = /(?:\/|(?:^|\/)\.{1,2})$/u.test(reference);
  const file = directoryRequest ? undefined : useFile(stem);
  if (file) return { path: file };
  const config = sources.get(posix.join(stem, "package.json"));
  if (!config) return { path: useIndex(stem) ?? null };
  const json = readJson(config);
  if (!json) return { path: null, reason: "Не установлен вход каталога CommonJS" };
  const main = json.value.main;
  if (main === undefined || main === "") return { path: useIndex(stem) ?? null };
  const target = typeof main === "string" && localPath(stem, main);
  const properties = jsonKeys(json, "main");
  if (!target || properties.length !== 1) {
    return { path: null, reason: "Не установлен вход каталога CommonJS" };
  }
  const [property] = properties;
  const targetPath = useFile(target) ?? useIndex(target) ?? useIndex(stem) ?? null;
  return { path: targetPath, evidence: [physicalRange(config, property, valueEnd(json.text, property))] };
}

function readTypeScriptConfig(file: SourceFile, sources: Sources): TypeScriptConfig | null {
  const options: TypeScriptConfig["options"] = new Map();
  const active = new Set<string>();
  let external = false;
  let visits = 0;

  function visit(current: SourceFile, depth: number): boolean {
    if (active.has(current.path) || depth > 8 || ++visits > 32) return false;
    const json = readJson(current, true);
    if (!json) return false;
    const ownOptions = jsonObject(json.value.compilerOptions);
    if (json.value.compilerOptions !== undefined && (!ownOptions || jsonKeys(json, "compilerOptions").length !== 1)) return false;
    for (const key of compilerOptions) {
      if (!ownOptions || !Object.hasOwn(ownOptions, key) || options.has(key)) continue;
      const positions = jsonKeys(json, key);
      if (positions.length !== 1) return false;
      options.set(key, { value: ownOptions[key], file: current, json, offset: positions[0] });
    }

    const parent = json.value.extends;
    if (parent === undefined) return true;
    const parents = typeof parent === "string" ? [parent]
      : Array.isArray(parent) && parent.every((item): item is string => typeof item === "string") ? parent : null;
    if (!parents || jsonKeys(json, "extends").length !== 1) return false;

    active.add(current.path);
    try {
      // Later entries in an extends array override earlier entries; stop after an opaque preset.
      for (const entry of [...parents].reverse()) {
        if (!entry.startsWith("./") && !entry.startsWith("../")) {
          if (!packageSpecifier.test(entry)) return false;
          external = true;
          return parents.every(item => item.startsWith("./") || item.startsWith("../") || packageSpecifier.test(item));
        }
        const path = localPath(posix.dirname(current.path), entry);
        const source = path ? (sources.get(path) ?? (!path.endsWith(".json") ? sources.get(path + ".json") : undefined)) : undefined;
        if (!source || !visit(source, depth + 1)) return false;
        if (external) break;
      }
      return true;
    } finally {
      active.delete(current.path);
    }
  }

  return visit(file, 0) ? { options, external } : null;
}

function unconfirmedTypeScript(reference: string) {
  return packageSpecifier.test(reference) ? undefined : unknownTypeScript;
}

function optionEvidence(option: CompilerOption): PhysicalRange {
  return physicalRange(option.file, option.offset, valueEnd(option.json.text, option.offset));
}

function typeScriptLookup({ options, external }: TypeScriptConfig, importer: string, sources: Sources) {
  const resolution = options.get("moduleResolution");
  const module = options.get("module");
  const target = options.get("target");
  const suffixes = options.get("moduleSuffixes");
  const mode = typeScriptLookupMode(resolution?.value, module?.value, target?.value);
  if (mode === null || suffixes && (!Array.isArray(suffixes.value)
    || suffixes.value.some(suffix => typeof suffix !== "string" || unsafePath.test(suffix) || suffix.includes("/")))) {
    return null;
  }
  const extension = posix.extname(importer).toLowerCase();
  // For modern Node, only a proven CommonJS importer permits extension probing.
  const extensionless = mode !== "modern-node" || extension === ".cts" ? []
    : extension === ".mts" ? null : commonJsPackage(importer, sources, true);
  // An opaque preset might select an ESM resolver. Only an explicit local
  // moduleResolution can prove a directory import; a direct file needs no such assumption.
  return {
    directoryLookup: mode === "directory" && (!external || resolution !== undefined),
    extensionless,
    suffixes: (suffixes?.value as string[] | undefined) ?? [""],
    evidence: [resolution ?? module ?? target, suffixes].flatMap(option => option ? [optionEvidence(option)] : []),
  };
}

function resolvePaths(importer: string, reference: string, config: TypeScriptConfig, sources: Sources): Resolution | undefined {
  const mappingOption = config.options.get("paths");
  const paths = jsonObject(mappingOption?.value);
  if (!mappingOption || !paths) {
    return config.external || mappingOption ? unconfirmedTypeScript(reference) : undefined;
  }
  const exact = Object.hasOwn(paths, reference);
  const match = exact ? [{ pattern: reference, capture: "", prefix: Infinity }] : Object.keys(paths).flatMap(pattern => {
    const [prefix, suffix, extra] = pattern.split("*");
    if (suffix === undefined || extra !== undefined || !reference.startsWith(prefix) || !reference.endsWith(suffix)
      || reference.length < prefix.length + suffix.length) return [];
    return [{ pattern, prefix: prefix.length, capture: reference.slice(prefix.length, reference.length - suffix.length) }];
  }).sort((left, right) => right.prefix - left.prefix);
  if (!match.length) return config.external ? unconfirmedTypeScript(reference) : undefined;
  const [{ pattern, prefix, capture }] = match;
  if (match[1]?.prefix === prefix) return { path: null, reason: "Неоднозначный шаблон paths TypeScript" };

  const lookup = typeScriptLookup(config, importer, sources);
  if (!lookup) return unknownTypeScript;
  const baseUrl = config.options.get("baseUrl");
  const base = baseUrl === undefined ? posix.dirname(mappingOption.file.path)
    : typeof baseUrl.value === "string" && localPath(posix.dirname(baseUrl.file.path), baseUrl.value);
  const replacements = paths[pattern];
  if (!base || !Array.isArray(replacements) || !replacements.length || replacements.some(value =>
    typeof value !== "string" || config.external && !baseUrl && !relativeSpecifier.test(value))) return unknownTypeScript;
  const { file, json, offset } = mappingOption;
  const mappingKeys = jsonKeys(json, pattern);
  if (mappingKeys.length !== 1) return unknownTypeScript;
  const mapping = mappingKeys[0];
  const evidence = [physicalRange(file, offset, valueEnd(json.text, mapping))];
  if (baseUrl) evidence.push(optionEvidence(baseUrl));
  evidence.push(...lookup.evidence);
  for (const replacement of replacements) {
    if (replacement.split("*").length > 2 || exact && replacement.includes("*")) return unknownTypeScript;
    const stem = localPath(base, replacement.replace("*", () => capture));
    if (!stem || lookup.directoryLookup && sources.has(posix.join(stem, "package.json"))) return unknownTypeScript;
    const possible = typeScriptMatches(stem, lookup, sources);
    if (!possible.length) continue;
    const matchEvidence = posix.extname(stem) ? evidence : [...evidence, ...lookup.extensionless ?? []];
    if (possible.length > 1) return { path: null, evidence: matchEvidence, reason: "В снимке несколько возможных файлов для paths TypeScript" };
    return { path: possible[0], evidence: matchEvidence };
  }
  return { path: null, evidence };
}

function resolveTypeScriptRelative(importer: string, reference: string, config: TypeScriptConfig | null | undefined, sources: Sources): Resolution | undefined {
  const rootDirs = config?.options.get("rootDirs");
  if (!config || !rootDirs && !config.options.has("moduleSuffixes")) return undefined;
  const lookup = typeScriptLookup(config, importer, sources);
  const stem = localPath(posix.dirname(importer), reference);
  if (!lookup || !stem) return unknownTypeScript;
  const evidence = [...lookup.evidence];
  const candidates = [stem];
  if (rootDirs) {
    if (!Array.isArray(rootDirs.value)) return unknownTypeScript;
    const dirs = rootDirs.value.map((dir: unknown) =>
      typeof dir === "string" ? localPath(posix.dirname(rootDirs.file.path), dir) : null);
    if (dirs.some(dir => dir === null)) return unknownTypeScript;
    const roots = dirs.filter(dir => dir !== null);
    const root = roots.filter(dir => dir === "." || stem.startsWith(dir + "/")).sort((a, b) => b.length - a.length)[0];
    if (root) {
      const suffix = posix.relative("/" + root, "/" + stem);
      candidates.push(...roots.filter(dir => dir !== root).map(dir => posix.join(dir, suffix)));
      evidence.push(optionEvidence(rootDirs));
    }
  }
  for (const candidate of candidates) {
    if (lookup.directoryLookup && sources.has(posix.join(candidate, "package.json"))) return unknownTypeScript;
    const matches = typeScriptMatches(candidate, lookup, sources);
    if (!matches.length) continue;
    const matchEvidence = posix.extname(candidate) ? evidence : [...evidence, ...lookup.extensionless ?? []];
    if (matches.length > 1) return { path: null, evidence: matchEvidence, reason: "В снимке несколько возможных файлов TypeScript" };
    return { path: matches[0], evidence: matchEvidence };
  }
  return { path: null, evidence };
}

function typeScriptMatches(
  stem: string, lookup: { directoryLookup: boolean; extensionless: PhysicalRange[] | null; suffixes: string[] }, sources: Sources,
) {
  if (lookup.extensionless === null && !posix.extname(stem)) return [];
  return [...new Set(typeScriptCandidates(stem, lookup.directoryLookup).flatMap(candidate => {
    const extension = /\.d\.[cm]?ts$/u.exec(candidate)?.[0] ?? posix.extname(candidate);
    const base = candidate.slice(0, -extension.length);
    const found = lookup.suffixes.map(suffix => base + suffix + extension).find(path => sources.has(path));
    return found ? [found] : [];
  }))];
}

function typeScriptLookupMode(resolution: unknown, module: unknown, targetVersion: unknown) {
  const lower = (value: unknown) => typeof value === "string" ? value.toLowerCase() : value;
  const mode = lower(resolution);
  const moduleKind = lower(module);
  const effective = mode === undefined ? moduleKind : mode;
  if (effective === "node16" || effective === "nodenext") return "modern-node";
  if (mode === "classic") return "file";
  if (mode === "node" || mode === "node10" || mode === "bundler") return "directory";
  if (mode !== undefined) return null;

  // The installed TypeScript defaults ES module output to Classic and CommonJS to Node10.
  switch (moduleKind) {
    case "commonjs":
    case "preserve":
      return "directory";
    case "es6":
    case "es2015":
    case "es2020":
    case "es2022":
    case "esnext":
    case "amd":
    case "system":
    case "umd":
    case "none":
      return "file";
    case undefined: {
      const target = lower(targetVersion);
      if (target === undefined || target === "es3" || target === "es5") return "directory";
      return typeof target === "string" && /^(?:es6|es20(?:1[5-9]|2[0-4])|esnext)$/u.test(target) ? "file" : null;
    }
    default:
      return null;
  }
}

function typeScriptCandidates(stem: string, directoryLookup: boolean) {
  const extension = posix.extname(stem);
  if (!extension) {
    const files = typeScriptExtensions.map(ext => stem + ext);
    return directoryLookup ? [...files, ...typeScriptExtensions.map(ext => posix.join(stem, "index" + ext))] : files;
  }
  const extensions = extension === ".mjs" ? [".mts", ".d.mts", ".mjs"]
    : extension === ".cjs" ? [".cts", ".d.cts", ".cjs"]
      : extension === ".js" || extension === ".jsx" ? typeScriptExtensions : [extension];
  return extensions.map(ext => stem.slice(0, -extension.length) + ext);
}

function inFunction(node: Node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (["function_declaration", "function_expression", "generator_function", "generator_function_declaration",
      "arrow_function", "method_definition"].includes(parent.type)) return true;
  }
  return false;
}

function nearestConfig(path: string, name: string, sources: Sources) {
  for (let directory = posix.dirname(path); ; directory = posix.dirname(directory)) {
    if (name === "package.json" && posix.basename(directory) === "node_modules") return undefined;
    const config = sources.get(posix.join(directory, name));
    if (config || directory === ".") return config;
  }
}

function localPath(directory: string, reference: string) {
  if (!reference || unsafePath.test(reference) || reference.startsWith("/") || /^[A-Za-z]:/u.test(reference)) return null;
  const path = posix.normalize(posix.join(directory, reference)).replace(/\/$/u, "");
  return path !== ".." && !path.startsWith("../") ? path : null;
}

function jsonObject(input: unknown): JsonObject | null {
  return typeof input === "object" && input !== null && !Array.isArray(input) ? input as JsonObject : null;
}

function readJson(file: SourceFile, jsonc = false) {
  const cache = jsonc ? parsedTypeScriptConfigs : parsedConfigs;
  if (cache.has(file)) return cache.get(file) ?? null;
  let config: JsonConfig | null = null;
  const source = file.text;
  if (source && source.length <= 128 * 1024) {
    const text = jsonc ? maskJsonc(source) : source;
    try {
      const value = jsonObject(JSON.parse(text));
      if (value) config = { text, value };
    } catch { /* Invalid JSON cannot prove a module context. */ }
  }
  cache.set(file, config);
  return config;
}

// Keep string literals and all physical offsets intact for evidence.
function maskJsonc(text: string) {
  return text.replace(/^\uFEFF/u, " ")
    .replace(/"(?:[^"\\]|\\[\s\S])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//gu, token =>
      token.startsWith("/") ? token.replace(/[^\r\n]/g, " ") : token)
    .replace(/"(?:[^"\\]|\\[\s\S])*"|,(?=\s*[}\]])/gu, token => token === "," ? " " : token);
}

// Configuration semantics come from parsed JSON. Match the physical key only
// when one unambiguous spelling occurs, skipping key-shaped text inside values.
function jsonKeys(config: JsonConfig, key: string) {
  if (!config.keys) {
    config.keys = new Map();
    for (const match of config.text.matchAll(/("(?:[^"\\]|\\[\s\S])*")(\s*:)?/gu)) {
      if (!match[2]) continue;
      const name = JSON.parse(match[1]) as string;
      const positions = config.keys.get(name) ?? [];
      positions.push(match.index);
      config.keys.set(name, positions);
    }
  }
  return config.keys.get(key) ?? [];
}

function valueEnd(text: string, keyOffset: number) {
  const key = /^"(?:[^"\\]|\\[\s\S])*"\s*:\s*/u.exec(text.slice(keyOffset))![0];
  const offset = keyOffset + key.length;
  const matching = /^(?:"(?:[^"\\]|\\[\s\S])*"|\[\s*(?:"(?:[^"\\]|\\[\s\S])*"\s*(?:,\s*"(?:[^"\\]|\\[\s\S])*"\s*)*)?\])/u.exec(text.slice(offset));
  return offset + (matching?.[0].length ?? 0);
}

function physicalRange(file: SourceFile, start: number, end: number): PhysicalRange {
  const line = (offset: number) => 1 + (file.text!.slice(0, offset).match(/\n/gu)?.length ?? 0);
  return { path: file.path, startLine: line(start), endLine: line(end) };
}
