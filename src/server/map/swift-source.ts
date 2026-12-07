import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { ExtractedFile, SourceFile } from "./extract.js";
import type { Declaration, LanguageFacts, PhysicalRange, StaticReference } from "./language-facts.js";
import { anchor } from "./source-syntax.js";

type SwiftTarget = { directory: string | null; evidence?: PhysicalRange };
type SwiftFacts = LanguageFacts & {
  swift: { targets: Map<string, SwiftTarget[]> | null; conditional: Set<StaticReference> };
};

const swiftIdentifier = /^[A-Za-z_]\w*$/u;
const sourceTargets = new Set([".target", ".executableTarget", ".testTarget", ".macro"]);

function conditionalRanges(root: Node) {
  const ranges: { start: number; end: number }[] = [];
  let start = 0;
  let depth = 0;
  for (const directive of root.descendantsOfType("directive")) {
    const token = directive.firstChild?.type;
    if (token === "#if" && depth++ === 0) start = directive.startIndex;
    if (token === "#endif" && --depth === 0) ranges.push({ start, end: directive.endIndex });
  }
  if (depth > 0) ranges.push({ start, end: root.endIndex });
  return (node: Node) => ranges.some(range => range.start <= node.startIndex && range.end > node.startIndex);
}

function callArguments(node?: Node | null) {
  const suffix = node?.namedChildren.find(child => child.type === "call_suffix");
  if (!suffix || suffix.namedChildren.length !== 1 || suffix.firstNamedChild?.type !== "value_arguments") return null;
  if (suffix.firstNamedChild.firstChild?.type !== "(") return null;
  const args = suffix.firstNamedChild.namedChildren.filter(child => !child.isExtra);
  return args.every(arg => arg.type === "value_argument") ? args : null;
}

function argumentValues(node?: Node | null) {
  const args = callArguments(node);
  if (!args) return null;
  const values = new Map<string, Node>();
  for (const arg of args) {
    const label = arg.childForFieldName("name")?.text;
    const value = arg.childForFieldName("value");
    if (!label || !value || values.has(label)) return null;
    values.set(label, value);
  }
  return values;
}

function stringLiteral(node?: Node | null) {
  if (node?.type !== "line_string_literal" || node.namedChildCount !== 1 || node.firstNamedChild?.type !== "line_str_text") return null;
  return node.firstNamedChild.text;
}

function readTargets(root: Node, path: string, isConditional: (node: Node) => boolean) {
  if (posix.basename(path) !== "Package.swift") return null;
  const items = root.namedChildren.filter(item => !item.isExtra && !isConditional(item));
  const properties = items.filter(item => item.type === "property_declaration" && item.childForFieldName("name")?.text === "package");
  if (properties.length !== 1
    || !items.some(item => item.type === "import_declaration" && item.lastNamedChild?.text === "PackageDescription")) return null;
  const property = properties[0];
  const binding = property.firstNamedChild;
  const packageCall = property.childForFieldName("value");
  if (binding?.type !== "value_binding_pattern" || !["let", "var"].includes(binding.text)
    || packageCall?.type !== "call_expression" || packageCall.firstNamedChild?.text !== "Package") return null;
  const targets = argumentValues(packageCall)?.get("targets");
  if (targets?.type !== "array_literal") return null;
  const map = new Map<string, SwiftTarget[]>();
  for (const target of targets.childrenForFieldName("element")) {
    const constructor = target.firstNamedChild?.text ?? "";
    if (target.type !== "call_expression" || !sourceTargets.has(constructor) || isConditional(target)) continue;
    const args = argumentValues(target);
    const name = stringLiteral(args?.get("name"));
    if (!args || !name || !swiftIdentifier.test(name)) continue;
    const fallback = (constructor === ".testTarget" ? "Tests/" : "Sources/") + name;
    const directory = args.has("path") ? stringLiteral(args.get("path")) : fallback;
    const localDirectory = directory && !/[:\\\u0000-\u001f]/u.test(directory)
      && !directory.startsWith("/") && !directory.split("/").includes("..")
      ? posix.join(posix.dirname(path), directory.normalize("NFC")).replace(/\/$/u, "") : null;
    const { line: startLine, endLine } = anchor(target);
    const matches = map.get(name) ?? [];
    matches.push({ directory: localDirectory, evidence: { path, startLine, endLine } });
    map.set(name, matches);
  }
  return map;
}

export function readSwiftSource(root: Node, path: string): SwiftFacts {
  const declarations: Declaration[] = [];
  const references: StaticReference[] = [];
  const conditional = new Set<StaticReference>();
  const isConditional = conditionalRanges(root);
  for (const item of root.namedChildren) {
    if (item.type === "import_declaration") {
      const identifier = item.namedChildren.find(child => child.type === "identifier");
      const name = identifier?.firstNamedChild?.text;
      if (!name || !swiftIdentifier.test(name)) continue;
      const reference: StaticReference = { ...anchor(item), kind: "imports", label: "Импортирует " + name,
        reference: name, target: null };
      if (isConditional(item)) conditional.add(reference);
      references.push(reference);
      continue;
    }
    const kind = item.type === "function_declaration" ? "function"
      : ["class_declaration", "protocol_declaration"].includes(item.type)
        && item.childForFieldName("declaration_kind")?.type !== "extension" ? "class" : undefined;
    const name = item.childForFieldName("name")?.text;
    if (kind && name) declarations.push({ ...anchor(item), kind, name });
  }
  return { declarations, references, swift: { targets: readTargets(root, path, isConditional), conditional } };
}

function factsOf(file: ExtractedFile) {
  return file.languageFacts && "swift" in file.languageFacts ? file.languageFacts as SwiftFacts : undefined;
}

export function resolveSwiftImports(files: readonly ExtractedFile[], sources: ReadonlyMap<string, SourceFile>) {
  const manifests = new Map<string, SwiftFacts["swift"]["targets"]>();
  const layouts = new Map<string, Set<string>>();
  const directories = new Set<string>();
  for (const file of files) {
    const path = file.coverage.path;
    if (posix.basename(path) === "Package.swift") manifests.set(posix.dirname(path), factsOf(file)?.swift.targets ?? null);
    if (!path.endsWith(".swift") || posix.basename(path) === "Package.swift") continue;
    for (let directory = posix.dirname(path); !directories.has(directory); directory = posix.dirname(directory)) {
      directories.add(directory);
    }
    const layout = /^(?:(.*)\/)?Sources\/([^/]+)\/.+$/u.exec(path);
    if (!layout || !swiftIdentifier.test(layout[2])) continue;
    const root = layout[1] || ".";
    const names = layouts.get(root) ?? new Set<string>();
    names.add(layout[2]);
    layouts.set(root, names);
  }

  const roots = new Set([...manifests.keys(), ...layouts.keys()]);
  for (const file of files) {
    const facts = factsOf(file);
    if (!facts?.references.length) continue;
    const path = file.coverage.path;
    let owner = posix.dirname(path);
    while (!roots.has(owner) && owner !== ".") owner = posix.dirname(owner);
    const scoped = roots.has(owner) ? [owner] : roots;
    for (const reference of facts.references) {
      const name = reference.reference!;
      const candidates = [...scoped].flatMap<SwiftTarget>(root => {
        const explicit = manifests.get(root)?.get(name);
        if (explicit) return explicit;
        if (!layouts.get(root)?.has(name)) return [];
        const directory = sources.has(posix.join(root, "Package.swift")) ? null : posix.join(root, "Sources", name);
        return [{ directory }];
      });
      const candidate = candidates.length === 1 ? candidates[0] : undefined;
      reference.evidence = candidates.flatMap(item => item.evidence ? [item.evidence] : []);
      if (!candidates.length) {
        reference.external = true;
      } else if (!candidate?.directory || !directories.has(candidate.directory) || facts.swift.conditional.has(reference)) {
        reference.reason = "Локальный таргет Swift не установлен однозначно";
      } else {
        reference.target = { kind: "directory", path: candidate.directory };
      }
    }
  }
}
