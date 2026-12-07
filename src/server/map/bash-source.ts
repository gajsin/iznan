import type { Node, Parser, Tree } from "web-tree-sitter";
import type { LanguageFacts } from "./language-facts.js";
import { anchor } from "./source-syntax.js";

export function hasBashShebang(line: string) {
  return /^#![ \t]*\/(?:[^\s/]+\/)*(?:bash(?:[ \t]|\r?$)|env[ \t]+(?:bash[ \t]*\r?$|-S[ \t]+bash(?:[ \t]|\r?$)))/u.test(line);
}

export function readBashFunctions(root: Node): LanguageFacts {
  const declarations = root.namedChildren.flatMap(node => {
    if (node.type !== "function_definition") return [];
    const name = node.childForFieldName("name");
    return name ? [{ ...anchor(node), name: name.text, kind: "function" as const }] : [];
  });
  return { declarations, references: [] };
}

// Bash delimits an old-style substitution before parsing its body as shell
// code. Tree-sitter instead consumes the closing backtick as part of a comment.
export function parseBashCommentSubstitutions(parser: Parser, text: string): Tree | null {
  const notes = [...text.matchAll(/`#(?:[^\\`\r\n]|\\[^\r\n`])*`/gu)];
  if (!notes.length) return null;

  function probe(matches: RegExpExecArray[]) {
    let end = 0;
    const parts: string[] = [];
    for (const { index, 0: note } of matches) {
      parts.push(text.slice(end, index), "`:" + " ".repeat(note.length - 3) + "`");
      end = index + note.length;
    }
    parts.push(text.slice(end));
    return parser.parse(parts.join(""));
  }

  // Verify the delimiters against the parsed tree. A lookalike in a quoted
  // literal, heredoc or normal comment must keep its original bytes.
  function substitutions(tree: Tree, matches: RegExpExecArray[]) {
    const ranges = new Map(tree.rootNode.descendantsOfType("command_substitution")
      .map(node => [node.startIndex, node.endIndex]));
    return matches.filter(match => ranges.get(match.index) === match.index + match[0].length);
  }

  const trial = probe(notes);
  if (!trial) return null;
  const verified = substitutions(trial, notes);
  if (verified.length === notes.length && !trial.rootNode.hasError) return trial;
  trial.delete();
  if (!verified.length || verified.length === notes.length) return null;
  const final = probe(verified);
  if (final && !final.rootNode.hasError && substitutions(final, verified).length === verified.length) return final;
  final?.delete();
  return null;
}
