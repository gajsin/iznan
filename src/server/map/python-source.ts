import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { ExtractedFile, SourceFile } from "./extract.js";
import type { LanguageFacts, StaticReference } from "./language-facts.js";
import { anchor, type Anchor } from "./source-syntax.js";

type PythonImport = Anchor & {
  module: string;
  member?: string;
  offset: number;
  condition?: StaticReference["condition"];
};

type PythonFacts = LanguageFacts & {
  python: { imports: PythonImport[]; attributes: Map<string, number> };
};

type Module = { path: string; kind: "module" | "package" | "namespace" };
type Lookup = { modules: Module[]; local: boolean; ambiguous: boolean };
type Roots = { absolute: string[]; boundary: string };

function importCondition(node: Node, path: string): StaticReference["condition"] {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type !== "block") continue;
    const owner = parent.parent;
    if (!owner || ["function_definition", "class_definition"].includes(owner.type)) continue;
    const test = owner.type === "if_statement" ? owner.childForFieldName("condition") : null;
    return {
      scope: "Python · " + path + ":" + (owner.startPosition.row + 1),
      profiles: [test?.text === "TYPE_CHECKING" ? "if TYPE_CHECKING" : "Условное выполнение"],
    };
  }
}

function bindingTargets(node: Node, remember: (name: string) => void) {
  if (node.type === "identifier") {
    remember(node.text);
  } else if (["pattern_list", "tuple_pattern", "list_pattern", "list_splat_pattern", "as_pattern_target"].includes(node.type)) {
    for (const child of node.namedChildren) bindingTargets(child, remember);
  }
}

export function readPythonSource(root: Node, path: string): PythonFacts {
  const declarations: LanguageFacts["declarations"] = [];
  const imports: PythonImport[] = [];
  const attributes = new Map<string, number>();
  const init = posix.basename(path) === "__init__.py";

  for (const item of root.namedChildren) {
    const definition = item.type === "decorated_definition" ? item.childForFieldName("definition") : item;
    const name = definition?.childForFieldName("name");
    if (name && definition && ["function_definition", "class_definition"].includes(definition.type)) {
      declarations.push({ ...anchor(item), name: name.text, kind: definition.type === "class_definition" ? "class" : "function" });
    }
  }

  const queue = [{ node: root, atModule: true }];
  while (queue.length) {
    const { node, atModule } = queue.pop()!;
    const remember = (name: string) => {
      if (init && atModule && !attributes.has(name)) attributes.set(name, node.startIndex);
    };
    if (["import_statement", "import_from_statement", "future_import_statement"].includes(node.type)) {
      const base = node.childForFieldName("module_name")?.text.replace(/\s+/gu, "")
        ?? (node.type === "future_import_statement" ? "__future__" : undefined);
      const names = node.childrenForFieldName("name");
      const condition = importCondition(node, path);
      const offset = node.startIndex;
      if (!names.length && base) {
        remember("*");
        imports.push({ ...anchor(node), module: base, offset, condition });
      }
      for (const item of names) {
        const name = (item.childForFieldName("name") ?? item).text.replace(/\s+/gu, "");
        const alias = item.childForFieldName("alias")?.text;
        if (node.type !== "future_import_statement") remember(alias ?? name.split(".")[0]);
        imports.push({
          ...anchor(names.length === 1 && node.startPosition.row === item.startPosition.row ? node : item),
          module: base ?? name, member: base ? name : undefined, offset, condition,
        });
      }
    } else if (["function_definition", "class_definition"].includes(node.type)) {
      const name = node.childForFieldName("name");
      if (name) remember(name.text);
    } else if (init && atModule) {
      const field = node.type === "as_pattern" ? "alias"
        : ["assignment", "augmented_assignment", "named_expression", "for_statement"].includes(node.type)
          ? (node.type === "named_expression" ? "name" : "left") : null;
      const target = field && node.childForFieldName(field);
      if (target) bindingTargets(target, remember);
    }
    const scope = atModule && !["function_definition", "class_definition", "lambda"].includes(node.type);
    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const child = node.namedChild(i);
      if (child) queue.push({ node: child, atModule: scope });
    }
  }
  return { declarations, references: [], python: { imports, attributes } };
}

function within(directory: string, root: string) {
  return root === "." || directory === root || directory.startsWith(root + "/");
}

function inferredRoots(paths: ReadonlyMap<string, SourceFile>) {
  const files = [...paths.keys()].filter(path => !/(?:^|\/)\.[^/]+(?:\/|$)/u.test(path)).sort();
  const first = files[0]?.split("/").slice(0, -1) ?? [];
  const last = files.at(-1)?.split("/") ?? [];
  const wrappers = ["."];
  for (const [index, part] of first.entries()) {
    if (part !== last[index] || index >= last.length - 1) break;
    const directory = first.slice(0, index + 1).join("/");
    if (paths.has(directory + "/__init__.py")) break;
    wrappers.push(directory);
  }
  return wrappers.reverse();
}

function packageRoot(text: string | null) {
  let section = "";
  const matches: string[] = [];
  for (const line of text?.split(/\r?\n/u) ?? []) {
    const header = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/u.exec(line);
    if (header) section = header[1].replace(/\s+/gu, "");
    const match = section === "tool.setuptools"
      ? /^\s*(?:package-dir|"package-dir"|'package-dir')\s*=\s*\{\s*(?:""|'')\s*=\s*(["'])([^"']+)\1\s*,?\s*\}\s*(?:#.*)?$/u.exec(line)
      : section === "tool.setuptools.package-dir"
        ? /^\s*(?:""|'')\s*=\s*(["'])([^"']+)\1\s*(?:#.*)?$/u.exec(line) : null;
    if (match) matches.push(match[2]);
  }
  const [directory] = matches;
  if (matches.length !== 1 || !/^[\p{L}\d_./-]+$/u.test(directory) || directory.startsWith("/")
    || directory.split("/").includes("..")) return undefined;
  return directory;
}

export function resolvePythonImports(files: readonly ExtractedFile[], sources: ReadonlyMap<string, SourceFile>) {
  const directories = new Set(["."]);
  const python = new Map<string, PythonFacts["python"]>();
  for (const file of files) {
    const path = file.coverage.path;
    if (path.endsWith(".py")) {
      for (let dir = posix.dirname(path); !directories.has(dir); dir = posix.dirname(dir)) directories.add(dir);
    }
    if ("python" in file.languageFacts) python.set(path, (file.languageFacts as PythonFacts).python);
  }
  const wrappers = inferredRoots(sources);
  const manifests = new Map<string, string | undefined>();
  function rootsFor(directory: string): Roots {
    for (let root = directory; ; root = posix.dirname(root)) {
      const manifest = sources.get(posix.join(root, "pyproject.toml"));
      if (manifest) {
        if (!manifests.has(root)) manifests.set(root, packageRoot(manifest.text));
        const configured = manifests.get(root);
        const src = posix.join(root, configured ?? "src");
        const boundary = within(directory, src) ? src : root;
        const absolute = configured ? (boundary === src ? [src] : [src, root])
          : directories.has(src) ? [src, root] : [root];
        return { absolute, boundary };
      }
      if (root === ".") return { absolute: wrappers, boundary: wrappers[0] };
    }
  }

  function lookup(roots: string[], parts: string[]): Lookup {
    const found = new Map<string, Module>();
    let local = false;
    let ambiguous = false;
    for (const root of roots) {
      let stem = root;
      for (const [index, part] of parts.entries()) {
        stem = posix.join(stem, part);
        const module = sources.has(stem + ".py");
        const initializer = sources.has(posix.join(stem, "__init__.py"));
        const namespace = directories.has(stem);
        if (!module && !initializer && !namespace) break;
        local = true;
        if (module && initializer) ambiguous = true;
        if (index === parts.length - 1) {
          if (module) found.set(stem + ".py", { path: stem + ".py", kind: "module" });
          if (initializer) {
            const path = posix.join(stem, "__init__.py");
            found.set(path, { path, kind: "package" });
          } else if (!module && namespace) found.set(stem, { path: stem, kind: "namespace" });
        } else if (module && !initializer) break;
      }
      if (!parts.length) {
        const path = posix.join(stem, "__init__.py");
        if (sources.has(path)) found.set(path, { path, kind: "package" });
        else if (directories.has(stem)) found.set(stem, { path: stem, kind: "namespace" });
      }
    }
    return { modules: [...found.values()], local, ambiguous: ambiguous || found.size > 1 };
  }

  function referenceFor(path: string, entry: PythonImport, roots: Roots): StaticReference {
    const { module, member, offset, ...where } = entry;
    const levels = module.match(/^\.+/u)?.[0].length ?? 0;
    const imported = member ? module + (module.endsWith(".") ? "" : ".") + member : module;
    const reference: StaticReference = { ...where, kind: "imports", label: "Импортирует " + imported, reference: module, target: null };
    const parts = module.slice(levels).split(".").filter(Boolean);
    let bases = roots.absolute;
    if (levels) {
      const directory = posix.dirname(path);
      const parent = posix.join(directory, "../".repeat(levels - 1)).replace(/\/$/u, "");
      if (!within(parent, roots.boundary) || parent === roots.boundary || parent === ".." || parent.startsWith("../")) {
        return { ...reference, reason: "Относительный импорт выходит за корень пакета Python" };
      }
      bases = [parent];
    }
    const result = lookup(bases, parts);
    if (result.ambiguous) return { ...reference, reason: "Несколько локальных модулей соответствуют импорту Python" };
    const [base] = result.modules;
    if (!base) return !levels && !result.local ? { ...reference, external: true }
      : { ...reference, reason: "Локальный модуль Python отсутствует в снимке" };

    const dependency = (item: Module): StaticReference => ({
      ...reference, target: item.kind === "namespace" ? { kind: "directory", path: item.path }
        : { kind: "files", paths: [item.path] },
    });
    if (!member || base.kind === "module") return dependency(base);

    const child = lookup([base.kind === "package" ? posix.dirname(base.path) : base.path], [member]);
    if (child.ambiguous) return { ...reference, reason: "Несколько локальных подмодулей соответствуют импорту Python" };
    const [submodule] = child.modules;
    const attributes = base.kind === "package" ? python.get(base.path)?.attributes : undefined;
    const before = (name: string) => {
      const binding = attributes?.get(name);
      return binding !== undefined && (base.path !== path || binding < offset);
    };
    if (submodule && (base.kind === "namespace" || (attributes && ![member, "__getattr__", "*"].some(before)))) {
      return dependency(submodule);
    }
    if (!submodule && base.kind === "package" && (parts.length || before(member))) return dependency(base);
    return { ...reference, reason: submodule ? "Атрибут пакета Python может перекрывать подмодуль"
      : "Локальный подмодуль Python отсутствует в снимке" };
  }

  for (const file of files) {
    const path = file.coverage.path;
    const facts = python.get(path);
    if (!facts?.imports.length) continue;
    const roots = rootsFor(posix.dirname(path));
    const seen = new Set<string>();
    for (const entry of facts.imports) {
      const reference = referenceFor(path, entry, roots);
      const key = JSON.stringify([reference.line, reference.endLine, reference.label, reference.target, reference.reason]);
      if (!seen.has(key)) file.languageFacts.references.push(reference);
      seen.add(key);
    }
  }
}
