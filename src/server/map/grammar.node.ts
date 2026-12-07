import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createParserFor } from "./grammar.js";

export const parserFor = createParserFor((name) =>
  readFile(join(process.cwd(), "vendor", "understand-anything", "grammars", `tree-sitter-${name}.wasm`)));
