import type { Node } from "web-tree-sitter";

export type Anchor = { line: number; endLine: number; column: number };

export function anchor(node: Node): Anchor {
  return { line: node.startPosition.row + 1, endLine: node.endPosition.row + 1, column: node.startPosition.column + 1 };
}

export function literal(node: Node | null | undefined): string | null {
  if (node?.type !== "string" || node.endIndex - node.startIndex > 512) return null;
  return /^(["'])([^"'\\\r\n]*)\1$/u.exec(node.text)?.[2] ?? null;
}
