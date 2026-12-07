import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { BrowserSnapshot } from "../domain/project.js";
import { EXTRACTOR_VERSION } from "../server/map/extract.js";
import type { ParserFor } from "../server/map/grammar.js";
import { buildStaticMap } from "../server/map/static-map.js";
import { readBrowserArchive } from "./zip.js";
import { ArchiveImportError } from "./zip-validation.js";

export async function buildBrowserSnapshot(file: Blob, name: string, parserFor: ParserFor): Promise<BrowserSnapshot> {
  const displayName = name.trim();
  if (displayName.length > 120 || /[\u0000-\u001f\u007f]/u.test(displayName)) {
    throw new ArchiveImportError("invalid_name", "Имя проекта должно содержать до 120 символов.");
  }
  const { files, emptyDirectories } = await readBrowserArchive(file);
  const map = await buildStaticMap(files, emptyDirectories, parserFor);
  return {
    project: {
      id: crypto.randomUUID(),
      snapshotId: crypto.randomUUID(),
      name: displayName || "Проект",
      createdAt: Date.now(),
      extractorVersion: EXTRACTOR_VERSION,
      sha256: await archiveHash(file),
      map,
    },
    files: files.flatMap(({ path, text }) => text === null ? [] : [{ path, text }]),
  };
}

async function archiveHash(file: Blob) {
  const hash = sha256.create();
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytesToHex(hash.digest());
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
}
