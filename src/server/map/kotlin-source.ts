import type { Node } from "web-tree-sitter";

function kotlinName(node: Node | null | undefined) {
  if (node?.type !== "identifier") return null;
  const name = node.text.replace(/^`(.*)`$/u, "$1");
  return name.includes(".") ? null : name;
}

export function kotlinDeclaration(node: Node) {
  const name = node.type === "type_alias" ? node.childForFieldName("type")
    : node.type === "property_declaration" ? node.namedChildren.find(child => child.type === "variable_declaration")?.firstNamedChild
    : node.childForFieldName("name");
  const modifiers = node.namedChildren.find(child => child.type === "modifiers");
  return {
    name: kotlinName(name),
    private: modifiers?.children.some(item => item.text === "private") ?? false,
  };
}

export function kotlinPackageName(node: Node | null | undefined) {
  const names = node?.namedChildren.filter(child => !child.isExtra).map(kotlinName);
  return names?.length && names.every(Boolean) ? names.join(".") : null;
}
