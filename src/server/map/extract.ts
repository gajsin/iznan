import type { Node, Parser } from "web-tree-sitter";
import { syntaxForPath, type Syntax } from "../../domain/languages.js";
import type { FileCoverage } from "../../domain/map-schema.js";
import { hasBashShebang, parseBashCommentSubstitutions } from "./bash-source.js";
import { readGoSource, resolveGoModules } from "./go-modules.js";
import type { ParserFor } from "./grammar.js";
import { extractHtmlSource } from "./html-source.js";
import type { LanguageFacts } from "./language-facts.js";
import { readLiteralDependencies, resolveTerraformReads } from "./literal-dependencies.js";
import { readPackageSource, resolvePackageImports } from "./module-declarations.js";
import { readPythonSource, resolvePythonImports } from "./python-source.js";
import { readRubySource } from "./ruby-source.js";
import { readRustSource, resolveRustImports } from "./rust-source.js";
import { readScriptModules } from "./script-modules.js";
import { readSqliteTables } from "./sqlite-source.js";
import { readSwiftSource, resolveSwiftImports } from "./swift-source.js";

export type SourceFile = {
  path: string;
  text: string | null;
  skipReason?: string;
};

export type ExtractedFile = {
  coverage: FileCoverage;
  lineCount: number;
  language: Syntax | null;
  languageFacts: LanguageFacts;
};

export const EXTRACTOR_VERSION = "16";

export async function extractFiles(input: readonly SourceFile[], parserFor: ParserFor): Promise<ExtractedFile[]> {
  const sources = [...input].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const sourceByPath = new Map(sources.map(file => [file.path, file]));
  const files: ExtractedFile[] = [];
  for (const file of sources) files.push(await extractFile(file, sourceByPath, parserFor));
  resolvePythonImports(files, sourceByPath);
  resolveGoModules(files, sourceByPath);
  resolvePackageImports(files);
  resolveRustImports(files);
  resolveSwiftImports(files, sourceByPath);
  resolveTerraformReads(files);
  return files;
}

async function extractFile({ path, text, skipReason }: SourceFile, sources: ReadonlyMap<string, SourceFile>,
  parserFor: ParserFor): Promise<ExtractedFile> {
  const file: ExtractedFile = {
    coverage: { path, status: "analyzed", reason: null },
    lineCount: text?.split("\n").length ?? 0,
    language: null,
    languageFacts: { declarations: [], references: [] },
  };
  if (text === null) {
    file.coverage = { path, status: "skipped", reason: skipReason ?? "Текст не включён в снимок" };
    return file;
  }
  const extensionLanguage = syntaxForPath(path);
  const bashShebang = !extensionLanguage && !path.slice(path.lastIndexOf("/") + 1).includes(".")
    && hasBashShebang(text.split("\n", 1)[0]);
  let language = extensionLanguage ?? (bashShebang ? "bash" : undefined);
  file.language = language ?? null;
  if (language === "html") {
    file.languageFacts = extractHtmlSource(path, text);
    return file;
  }
  if (!language) {
    file.coverage = { path, status: "unsupported", reason: "Формат не разбирается статически" };
    return file;
  }
  if (bashShebang) file.coverage.language = "Shell";

  const parser = await parserFor(language);
  let tree: ReturnType<Parser["parse"]> = null;
  try {
    const isC = language === "c" || language === "cpp";
    // At EOF the grammar needs a newline for C directives and Go's implicit semicolon.
    tree = parser.parse((isC || language === "go") && !text.endsWith("\n") ? text + "\n" : text);
    if (language === "bash" && tree?.rootNode.hasError) {
      const corrected = parseBashCommentSubstitutions(parser, text);
      if (corrected) {
        tree.delete();
        tree = corrected;
      }
    }
    if (language === "c" && /\.h$/iu.test(path) && (!tree || tree.rootNode.hasError)) {
      const cppParser = await parserFor("cpp");
      try {
        const cppTree = cppParser.parse(text.endsWith("\n") ? text : text + "\n");
        const cppRoot = cppTree?.rootNode;
        if (cppRoot && (!cppRoot.hasError
          || (firstSyntaxError(cppRoot)?.startIndex ?? -1) > (firstSyntaxError(tree?.rootNode)?.startIndex ?? -1))) {
          tree?.delete();
          tree = cppTree;
          language = file.language = "cpp";
          file.coverage.language = "C++";
        } else {
          cppTree?.delete();
        }
      } finally {
        cppParser.delete();
      }
    }
    const root = tree?.rootNode;
    // The SQL grammar exposes bad numeric and BLOB tokens without an ERROR node.
    const malformed = language === "sql" && root && !root.hasError
      ? root.descendantsOfType(["malformed_number_id", "malformed_blob_literal"])[0] : undefined;
    if (!root || root.hasError || malformed) {
      const error = malformed ?? firstSyntaxError(root);
      file.coverage.status = "syntax-error";
      file.coverage.reason = error ? "Грамматика не разобрала код со строки " + (error.startPosition.row + 1) + "."
        : "Грамматика не смогла разобрать файл.";
      if (root && isC) {
        const { references } = readLiteralDependencies(language, root, path, sources);
        file.languageFacts.references = references;
      }
      return file;
    }
    switch (language) {
      case "javascript":
      case "typescript":
      case "tsx": file.languageFacts = readScriptModules(root, path, language, sources); break;
      case "python": file.languageFacts = readPythonSource(root, path); break;
      case "go": file.languageFacts = readGoSource(root, path); break;
      case "java":
      case "csharp":
      case "kotlin": file.languageFacts = readPackageSource(root, language); break;
      case "rust": file.languageFacts = readRustSource(root, path); break;
      case "ruby": file.languageFacts = readRubySource(root, path); break;
      case "swift": file.languageFacts = readSwiftSource(root, path); break;
      case "sql": file.languageFacts = readSqliteTables(root, path); break;
      default: file.languageFacts = readLiteralDependencies(language, root, path, sources);
    }
    file.coverage.reason = file.languageFacts.coverageReason ?? null;
    return file;
  } finally {
    tree?.delete();
    parser.delete();
  }
}

function firstSyntaxError(node: Node | undefined) {
  while (node?.hasError && !node.isError && !node.isMissing) {
    node = node.children.find(child => child.hasError || child.isMissing);
  }
  return node;
}
