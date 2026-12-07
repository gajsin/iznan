import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { ExtractedFile } from "./extract.js";
import { kotlinDeclaration, kotlinPackageName } from "./kotlin-source.js";
import type { LanguageFacts, StaticReference } from "./language-facts.js";
import { anchor } from "./source-syntax.js";

type Language = "java" | "kotlin" | "csharp";
type PackageFacts = LanguageFacts & {
  packages: Set<string>;
  names: Set<string>;
  privateNames: Set<string>;
  imports: { reference: StaticReference; name: string; member: boolean; packageWildcard: boolean }[];
};

const types = new Set([
  "class_declaration", "interface_declaration", "enum_declaration", "record_declaration", "struct_declaration",
  "object_declaration", "annotation_type_declaration",
]);

function qualifiedText(node?: Node | null): string {
  if (!node) return "";
  if (!node.childCount) return node.text;
  return node.children.filter(child => !child.isExtra).map(qualifiedText).join("");
}

export function readPackageSource(root: Node, language: Language): PackageFacts {
  const facts: PackageFacts = {
    declarations: [], references: [], imports: [], packages: new Set(), names: new Set(), privateNames: new Set(),
  };
  const header = root.namedChildren.find(node =>
    node.type === "package_declaration" || node.type === "package_header" || node.type === "file_scoped_namespace_declaration");
  const packageName = header?.childForFieldName("name") ?? header?.namedChildren.find(child => !child.isExtra);
  const namespace = language === "kotlin" ? kotlinPackageName(packageName) ?? "" : qualifiedText(packageName);

  function readScope(scope: Node, current: string) {
    if (current) facts.packages.add(current);
    for (const node of scope.namedChildren) {
      const name = node.childForFieldName("name");
      const kotlin = language === "kotlin" ? kotlinDeclaration(node) : undefined;
      const names = kotlin?.private ? facts.privateNames : facts.names;
      if (language === "csharp" && node.type === "namespace_declaration") {
        const body = node.childForFieldName("body");
        if (body && name) readScope(body, [current, qualifiedText(name)].filter(Boolean).join("."));
      } else if (types.has(node.type) && name) {
        const declared = kotlin?.name ?? name.text;
        facts.declarations.push({ ...anchor(node), kind: "class", name: declared });
        names.add([current, declared].filter(Boolean).join("."));
        if (language !== "kotlin") {
          const body = node.childForFieldName("body");
          for (const method of body?.namedChildren ?? []) {
            if (method.type !== "method_declaration") continue;
            const member = method.childForFieldName("name");
            if (member) facts.declarations.push({ ...anchor(method), kind: "function", name: name.text + "." + member.text });
          }
        }
      } else if (language === "kotlin" && ["function_declaration", "type_alias", "property_declaration"].includes(node.type)) {
        const declared = kotlin?.name;
        if (!declared) continue;
        names.add([current, declared].filter(Boolean).join("."));
        if (node.type === "function_declaration") facts.declarations.push({ ...anchor(node), kind: "function", name: declared });
      } else if (node.type === "import_declaration" || node.type === "import" || node.type === "using_directive") {
        const named = node.type === "using_directive"
          ? node.namedChildren.findLast(item => item.id !== name?.id && !item.isExtra)
          : node.namedChildren.find(item => !item.isExtra);
        const raw = language === "kotlin" ? kotlinPackageName(named) : qualifiedText(named);
        if (!raw) continue;
        const wildcard = node.children.some(child => child.type === "*" || child.type === "asterisk");
        const isStatic = language === "java" && node.children.some(child => child.type === "static");
        const display = raw + (wildcard ? ".*" : "");
        const reference: StaticReference = { ...anchor(node), kind: "imports", label: "Импортирует " + display, reference: display, target: null };
        facts.imports.push({ name: raw.replace(/^global::/u, ""), reference,
          member: isStatic && !wildcard, packageWildcard: wildcard && !isStatic });
      }
    }
  }

  readScope(root, namespace);
  return facts;
}

export function resolvePackageImports(files: readonly ExtractedFile[]) {
  const names = new Map<string, Set<string>>();
  const packages = new Map<string, Set<string>>();
  const privateNames = new Set<string>();
  function add(index: Map<string, Set<string>>, language: string, key: string, path: string) {
    const id = language + ":" + key;
    const items = index.get(id) ?? new Set();
    items.add(path);
    index.set(id, items);
  }
  for (const { language, languageFacts, coverage } of files) {
    if (!language || !("packages" in languageFacts)) continue;
    const facts = languageFacts as PackageFacts;
    for (const name of facts.names) {
      if (language === "kotlin" && coverage.path.endsWith(".kts")) privateNames.add(language + ":" + name);
      else add(names, language, name, coverage.path);
    }
    for (const name of facts.privateNames) privateNames.add(language + ":" + name);
    for (const name of facts.packages) add(packages, language, name, coverage.path);
  }
  for (const { language, languageFacts, coverage } of files) {
    if (!("packages" in languageFacts)) continue;
    const facts = languageFacts as PackageFacts;
    for (const { name, reference, member, packageWildcard } of facts.imports) {
      const key = language + ":" + (member ? name.slice(0, name.lastIndexOf(".")) : name);
      const targets = packageWildcard ? undefined : names.get(key);
      const namespace = language === "csharp" || packageWildcard ? packages.get(key) : undefined;
      const paths = [...new Set([...(targets ?? []), ...(namespace ?? [])])];
      if (!paths.length) {
        if (privateNames.has(key)) reference.reason = "Локальное объявление недоступно для импорта";
        else reference.external = true;
      } else if (paths.length > 1 && !targets && namespace) {
        const otherFiles = paths.filter(path => path !== coverage.path);
        const directories = new Set(otherFiles.map(path => posix.dirname(path)));
        for (const path of directories) {
          facts.references.push({ ...reference, target: { kind: "directory", path } });
        }
        continue;
      } else {
        if (!targets && namespace && paths[0] === coverage.path) continue;
        reference.target = { kind: "files", paths };
      }
      facts.references.push(reference);
    }
  }
}
