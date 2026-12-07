import type { BrowserSnapshot } from "../domain/project.js";
import type { ImportResult } from "./import-worker.js";

export async function importArchive(file: File, name: string, signal?: AbortSignal): Promise<BrowserSnapshot> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL("./import-worker.ts", import.meta.url), { type: "module" });
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<BrowserSnapshot>((resolve, reject) => {
      onAbort = () => reject(signal?.reason);
      signal?.addEventListener("abort", onAbort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<ImportResult>) => {
        if (data.ok) resolve(data.snapshot);
        else reject(Object.assign(new Error(data.error.message), { code: data.error.code }));
      };
      worker.onerror = worker.onmessageerror = () => {
        reject(new Error("Не удалось запустить анализ ZIP в браузере."));
      };
      worker.postMessage({ file, name });
    });
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    worker.terminate();
  }
}
