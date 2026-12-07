export class ArchiveImportError extends Error {
  constructor(readonly code: string, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

type ArchivePath = { path: string; directory: boolean; explicit: boolean; hasChildren: boolean };

export class ArchivePaths {
  private readonly names = new Map<string, ArchivePath>();

  add(raw: string, attributes: number, encrypted: boolean, size: number) {
    const directory = raw.endsWith("/");
    const path = (directory ? raw.slice(0, -1) : raw).normalize("NFC");
    const parts = path.split("/");
    const unixType = (attributes >>> 16) & 0o170000;
    if (encrypted || (attributes & 0x400) !== 0
      || (unixType && unixType !== (directory ? 0o040000 : 0o100000))
      || (directory && size !== 0)) {
      throw invalidArchive("Архив содержит защищённую запись, ссылку или особый файл.");
    }
    if (path.length > 512 || parts.some(unsafeWindowsName)) {
      throw invalidArchive("Архив содержит недопустимый путь.");
    }

    let prefix = "";
    for (const [index, part] of parts.entries()) {
      prefix += (index ? "/" : "") + part;
      const key = prefix.toUpperCase();
      const existing = this.names.get(key);
      const explicit = index === parts.length - 1;
      const isDirectory = !explicit || directory;
      if (existing && (existing.path !== prefix || existing.directory !== isDirectory || (existing.explicit && explicit))) {
        throw invalidArchive("Архив содержит совпадающие или конфликтующие пути.");
      }
      this.names.set(key, { path: prefix, directory: isDirectory, explicit: explicit || existing?.explicit === true,
        hasChildren: !explicit || existing?.hasChildren === true });
    }
    return { path, directory };
  }

  emptyDirectories() {
    return [...this.names.values()].filter((entry) => entry.directory && !entry.hasChildren).map((entry) => entry.path).sort();
  }
}

function unsafeWindowsName(part: string) {
  return !part || part === "." || part === ".." || part.length > 255 || /[\\:<>"|?*\u0000-\u001f]/u.test(part)
    || /[. ]$/u.test(part)
    || /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(?:\.|$)/iu.test(part)
    || /~[1-9]\d*(?:\.|$)/u.test(part);
}

export function skippedPath(path: string) {
  const parts = path.toLowerCase().split("/");
  if (parts.some((part) => [".git", "node_modules", "__pycache__", ".venv"].includes(part))) return "Служебный каталог";
  const name = parts.at(-1)!;
  if (/^\.env(?:[.-]|$)|^(?:id_rsa|id_ed25519|credentials|secrets?)(?:[.-]|$)|\.(?:pem|key|pfx|p12)$/u.test(name)) {
    return "Вероятный файл секретов";
  }
  if (/\.(?:sqlite3?|db|dump)(?:-(?:wal|shm|journal))?$/u.test(name)) return "Файл базы данных или дамп";
  return null;
}

export function decodeArchiveText(bytes: Uint8Array | null) {
  if (bytes === null) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return /[\u0000-\u0008\u000e-\u001f]/u.test(text) ? null : text;
  } catch {
    return null;
  }
}

export function invalidArchive(message: string, options?: ErrorOptions) {
  return new ArchiveImportError("invalid_zip", message, options);
}

export function archiveLimit(message: string) {
  return new ArchiveImportError("body_limit", message);
}
