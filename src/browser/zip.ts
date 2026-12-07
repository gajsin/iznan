import { BlobReader, ZipReader } from "@zip.js/zip.js";
import type { Entry } from "@zip.js/zip.js";
import { limits } from "../domain/import-limits.js";
import type { SourceFile } from "../server/map/extract.js";
import { ArchiveImportError, ArchivePaths, archiveLimit, decodeArchiveText, invalidArchive, skippedPath } from "./zip-validation.js";

// zip.js buffers the central directory, even with a seekable Blob. Bound the reader's
// metadata reads separately from streamed entry data so a bad directory size stays cheap.
const metadataReadLimit = 8 * 1024 * 1024;
const localHeaderSize = 30;

class ArchiveReader extends BlobReader {
  override readUint8Array(index: number, length: number) {
    if (length > metadataReadLimit) throw archiveLimit("Служебные данные ZIP превышают лимит 8 МиБ.");
    return super.readUint8Array(index, length);
  }
}

export async function readBrowserArchive(file: Blob) {
  if (file.size > limits.zipBytes) throw archiveLimit("Размер ZIP превышает лимит.");
  const zip = new ZipReader(new ArchiveReader(file), { strictness: "strict", filenameEncoding: "cp437" });
  try {
    const paths = new ArchivePaths();
    const entries = [];
    let total = 0;
    for await (const entry of zip.getEntriesGenerator()) {
      if (entries.length >= limits.entries) throw archiveLimit("В архиве слишком много записей.");
      const { directory, path } = paths.add(entry.filename, entry.externalFileAttributes, entry.encrypted, entry.uncompressedSize);
      if (directory !== entry.directory || (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)
        || !validSize(entry.uncompressedSize) || !validSize(entry.compressedSize)) {
        throw invalidArchive("Архив содержит запись неподдерживаемого формата.");
      }
      total += entry.uncompressedSize;
      if (total > limits.unpackedBytes) throw archiveLimit("Размер распакованного архива превышает лимит.");
      entries.push({ entry, path, directory });
    }
    if (!entries.some(({ directory }) => !directory)) throw invalidArchive("В архиве отсутствуют файлы.");

    const files: SourceFile[] = [];
    let stored = 0;
    for (const { entry, path, directory } of entries) {
      await verifyLocalHeader(file, entry);
      const reason = directory ? "Папка" : skippedPath(path)
        ?? (entry.uncompressedSize > limits.fileBytes ? "Файл превышает лимит размера источника" : null);
      const text = await readEntry(entry, reason === null);
      if (directory) continue;
      if (text !== null) {
        stored += entry.uncompressedSize;
        if (stored > limits.sourceBytes) throw archiveLimit("Суммарный размер текстовых файлов превышает лимит.");
      }
      files.push({ path, text, ...(text === null && { skipReason: reason ?? "Файл не является читаемым UTF-8" }) });
    }
    return { files, emptyDirectories: paths.emptyDirectories() };
  } catch (error) {
    if (error instanceof ArchiveImportError) throw error;
    throw invalidArchive("Архив повреждён или использует неподдерживаемый формат.", { cause: error });
  } finally {
    await zip.close();
  }
}

function validSize(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

async function verifyLocalHeader(file: Blob, entry: Entry) {
  const end = entry.offset + localHeaderSize;
  const bytes = await file.slice(entry.offset, end).arrayBuffer();
  const header = new DataView(bytes);
  if (bytes.byteLength !== localHeaderSize || header.getUint32(0, true) !== 0x04034b50) {
    throw invalidArchive("Не найден локальный заголовок записи ZIP.");
  }

  const flags = header.getUint16(6, true);
  const nameLength = header.getUint16(26, true);
  const extraLength = header.getUint16(28, true);
  const name = new Uint8Array(await file.slice(end, end + nameLength).arrayBuffer());
  if (flags !== entry.rawBitFlag || header.getUint16(8, true) !== entry.compressionMethod
    || nameLength !== entry.rawFilename.length || name.length !== nameLength
    || name.some((value, index) => entry.rawFilename[index] !== value)
    || end + nameLength + extraLength + entry.compressedSize > file.size) {
    throw invalidArchive("Описание записи ZIP не совпадает с локальным заголовком.");
  }

  const packed = header.getUint32(18, true);
  const unpacked = header.getUint32(22, true);
  if (!(flags & 8) && (header.getUint32(14, true) !== entry.crc32
    || (packed !== 0xffffffff && packed !== entry.compressedSize)
    || (unpacked !== 0xffffffff && unpacked !== entry.uncompressedSize))) {
    throw invalidArchive("Размер или контрольная сумма записи ZIP не совпадает с заголовком.");
  }
}

async function readEntry(entry: Entry, retain: boolean) {
  const text = retain ? new Uint8Array(entry.uncompressedSize) : null;
  let size = 0;
  // The reader provides getData on directories too, where it validates the empty payload.
  if (!("getData" in entry) || typeof entry.getData !== "function") {
    throw invalidArchive("Не удалось прочитать запись ZIP.");
  }
  await entry.getData(new WritableStream<Uint8Array>({
    write(chunk) {
      if (size + chunk.byteLength > entry.uncompressedSize) {
        throw invalidArchive("Размер распакованного файла не совпадает с заголовком ZIP.");
      }
      text?.set(chunk, size);
      size += chunk.byteLength;
    },
  }), { useWebWorkers: false, checkCrc32: true, checkOverlappingEntry: true });
  if (size !== entry.uncompressedSize) throw invalidArchive("Размер распакованного файла не совпадает с заголовком ZIP.");
  return decodeArchiveText(text);
}
