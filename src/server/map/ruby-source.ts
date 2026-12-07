import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { Declaration, LanguageFacts, StaticReference } from "./language-facts.js";
import { anchor, literal } from "./source-syntax.js";

const declarationKinds = new Map<string, Declaration["kind"]>([
  ["class", "class"], ["module", "class"], ["method", "function"],
]);

export function readRubySource(root: Node, path: string): LanguageFacts {
  const declarations: Declaration[] = [];
  const references: StaticReference[] = [];
  const overrides = new Set(root.descendantsOfType(["method", "singleton_method", "alias", "undef"]).flatMap(node => {
    if (node.type === "undef") return node.namedChildren.map(name => name.text);
    const name = node.childForFieldName("name") ?? (node.type === "alias" ? node.firstNamedChild : null);
    return name ? [name.text.replace(/^:/u, "").replace(/^(["'])(.*)\1$/u, "$2")] : [];
  }));
  for (const item of root.namedChildren) {
    const kind = declarationKinds.get(item.type);
    const name = item.childForFieldName("name");
    if (kind && name) declarations.push({ ...anchor(item), kind, name: name.text });
  }
  for (const item of root.descendantsOfType("call")) {
    if (item.childForFieldName("receiver")) continue;
    const method = item.childForFieldName("method")?.text;
    if (method !== "require" && method !== "require_relative") continue;
    const args = item.childForFieldName("arguments")?.namedChildren.filter(node => !node.isExtra);
    const arg = args?.length === 1 ? args[0] : null;
    const raw = arg?.namedChildCount === 1 && arg.firstNamedChild?.type === "string_content" ? literal(arg) : null;
    if (method === "require" && (!raw || overrides.has(method))) continue;
    const reference: StaticReference = {
      ...anchor(item), kind: "loads", label: raw ? "Подключает " + raw : "Вычисляемый require_relative",
      reference: raw ?? undefined, target: null,
    };
    if (method === "require" && raw) {
      reference.external = !/^(?:\.{1,2}\/|\/|[A-Za-z]:|~)/u.test(raw);
      if (!reference.external) reference.reason = "Каталог поиска относительного require не установлен";
    }
    if (method === "require_relative" && !overrides.has(method) && raw && !/^(?:\/|[A-Za-z]:|~)/u.test(raw) && !raw.endsWith("/")) {
      const ext = posix.extname(raw);
      const target = posix.join(posix.dirname(path), ext ? raw : raw + ".rb");
      if ((!ext || ext === ".rb") && !target.startsWith("../")) reference.target = { kind: "files", paths: [target] };
    }
    references.push(reference);
  }
  return { declarations, references };
}
