import type { BrowserSnapshot } from "../domain/project.js";
import { createParserFor, GrammarUnavailable } from "../server/map/grammar.js";
import { buildBrowserSnapshot } from "./import-snapshot.js";
import { ArchiveImportError } from "./zip-validation.js";

type ImportRequest = { file: File; name: string };
export type ImportResult = { ok: true; snapshot: BrowserSnapshot }
  | { ok: false; error: { code: string; message: string } };

const wasmRoot = `/wasm/${process.env.NEXT_PUBLIC_IZNAN_WASM_VERSION}`;
const parserFor = createParserFor(async (name) => {
  const response = await fetch(`${wasmRoot}/tree-sitter-${name}.wasm`);
  if (!response.ok) throw new Error("Грамматика недоступна.");
  return new Uint8Array(await response.arrayBuffer());
}, { locateFile: () => `${wasmRoot}/web-tree-sitter.wasm` });

self.addEventListener("message", async ({ data }: MessageEvent<ImportRequest>) => {
  let result: ImportResult;
  try {
    result = { ok: true, snapshot: await buildBrowserSnapshot(data.file, data.name, parserFor) };
  } catch (error) {
    result = { ok: false, error: error instanceof ArchiveImportError
      ? { code: error.code, message: error.message }
      : error instanceof GrammarUnavailable
        ? { code: "grammar_unavailable", message: error.message }
        : { code: "internal_error", message: "Не удалось построить карту проекта." } };
  }
  self.postMessage(result);
});
