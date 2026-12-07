import { Fragment } from "react";

type TokenKind = "plain" | "comment" | "string" | "keyword" | "number" | "call" | "tag";
type Token = { kind: TokenKind; text: string };

const KEYWORDS = new Set([
  "import", "from", "export", "default", "as", "return", "if", "else", "elif", "for", "while", "in", "of",
  "class", "def", "function", "async", "await", "const", "let", "var", "type", "interface", "struct",
  "enum", "fn", "pub", "mod", "use", "with", "try", "except", "catch", "finally", "raise", "throw", "new",
  "switch", "case", "break", "continue", "not", "and", "or", "is", "pass", "yield", "lambda", "static",
  "public", "private", "protected", "void", "package", "require", "include", "select", "insert", "into",
  "values", "update", "delete", "where", "join", "create", "table", "true", "false", "null", "none",
  "True", "False", "None", "self", "this", "super",
]);

const HASH_COMMENT_EXTS = new Set([
  "py", "sh", "bash", "zsh", "rb", "yml", "yaml", "toml", "tf", "hcl", "conf", "ini", "cfg", "mk", "r",
]);

const TOKEN_HASH_RE =
  /(#.*$|\/\/.*$|\/\*.*?\*\/|<!--.*?-->)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(<\/?[A-Za-z][\w:-]*\b|\/>)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][\w$]*\b(?=\s*\())|(\b[A-Za-z_][\w$]*\b)/gu;

const TOKEN_SLASH_RE =
  /(\/\/.*$|\/\*.*?\*\/|<!--.*?-->)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(<\/?[A-Za-z][\w:-]*\b|\/>)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][\w$]*\b(?=\s*\())|(\b[A-Za-z_][\w$]*\b)/gu;

function usesHashComments(path?: string) {
  if (!path) return false;
  const base = path.split("/").at(-1)?.toLowerCase() ?? "";
  if (base === "dockerfile" || base === "makefile") return true;
  const dot = base.lastIndexOf(".");
  if (dot < 0) return false;
  return HASH_COMMENT_EXTS.has(base.slice(dot + 1));
}

function tokenizeCodeLine(line: string, path?: string): Token[] {
  if (!line) return [];
  const tokens: Token[] = [];
  let cursor = 0;
  const re = usesHashComments(path) ? TOKEN_HASH_RE : TOKEN_SLASH_RE;
  re.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (match.index > cursor) {
      tokens.push({ kind: "plain", text: line.slice(cursor, match.index) });
    }
    const text = match[0];
    let kind: TokenKind = "plain";
    if (match[1]) kind = "comment";
    else if (match[2]) kind = "string";
    else if (match[3]) kind = "tag";
    else if (match[4]) kind = "number";
    else if (match[5]) kind = KEYWORDS.has(text) ? "keyword" : "call";
    else if (match[6] && KEYWORDS.has(text)) kind = "keyword";
    tokens.push({ kind, text });
    cursor = match.index + text.length;
  }
  if (cursor < line.length) {
    tokens.push({ kind: "plain", text: line.slice(cursor) });
  }
  return tokens;
}

export function HighlightedCodeLine({ line, path }: { line: string; path?: string }) {
  if (!line) return <>{" "}</>;
  const tokens = tokenizeCodeLine(line, path);
  return (
    <>
      {tokens.map((token, index) =>
        token.kind === "plain" ? (
          <Fragment key={index}>{token.text}</Fragment>
        ) : (
          <span key={index} className={`tok-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </>
  );
}
