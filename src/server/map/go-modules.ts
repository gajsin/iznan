import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { ExtractedFile, SourceFile } from "./extract.js";
import type { Declaration, LanguageFacts, PhysicalRange, StaticReference } from "./language-facts.js";
import { anchor } from "./source-syntax.js";

type GoFacts = LanguageFacts & {
  go: { name?: string; conditional: boolean; packageLine?: PhysicalRange };
};

const packagePath = /^[A-Za-z0-9_][\w.-]*(?:\/[A-Za-z0-9_][\w.-]*)*$/u;
// Filename constraints include historical platforms.
const platformSuffix = /_(?:aix|android|darwin|dragonfly|freebsd|hurd|illumos|ios|js|linux|nacl|netbsd|openbsd|plan9|solaris|wasip1|windows|zos|386|amd64(?:p32)?|arm(?:64)?(?:be)?|loong64|mips(?:le|64(?:le|p32(?:le)?)?)?|ppc(?:64(?:le)?)?|riscv(?:64)?|s390x?|sparc(?:64)?|wasm)\.go$/u;

export function readGoSource(root: Node, path: string): GoFacts {
  const declarations: Declaration[] = [];
  for (const item of root.namedChildren) {
    if (item.type === "function_declaration") {
      const name = item.childForFieldName("name");
      if (name) declarations.push({ ...anchor(item), kind: "function", name: name.text });
    } else if (item.type === "type_declaration") {
      for (const spec of item.namedChildren) {
        const name = spec.childForFieldName("name");
        if (name) declarations.push({ ...anchor(spec), kind: "class", name: name.text });
      }
    }
  }

  const references = root.descendantsOfType("import_spec").flatMap((node): StaticReference[] => {
    const raw = node.childForFieldName("path")?.text;
    if (!raw) return [];
    const reference = raw.slice(1, -1);
    return [{ ...anchor(node), kind: "imports", label: "Импортирует " + reference, reference, target: null }];
  });
  const clause = root.namedChildren.find(node => node.type === "package_clause");
  const name = clause?.namedChildren.find(node => node.type === "package_identifier")?.text;
  const packageLine = clause && { path, startLine: clause.startPosition.row + 1, endLine: clause.endPosition.row + 1 };
  const conditional = platformSuffix.test(posix.basename(path).replace(/_test\.go$/u, ".go"))
    || root.namedChildren.some(node => node.endIndex <= (clause?.startIndex ?? 0) && node.type === "comment"
      && /^\/\/(?:go:build\s|\s*\+build\s)/u.test(node.text))
    || references.some(entry => entry.reference === "C");
  return { declarations, references, go: { name, packageLine, conditional } };
}

type GoReplacement = { name: string; local: boolean };
type GoManifest = { name: string; directory: string; evidence: PhysicalRange; replace: GoReplacement[]; requires: string[] };

function withinPath(path: string, prefix: string) {
  return path === prefix || path.startsWith(prefix + "/");
}

function goManifest({ path, text }: SourceFile): GoManifest | null {
  if (!text || text.length > 128 * 1024) return null;
  const lines = text.split(/\r?\n/u);
  let module: GoManifest | null = null;
  let group = "";
  const replace: GoReplacement[] = [], requires: string[] = [];
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(/\/\/.*$/u, "").trim();
    if (!line) continue;
    if (group && line === ")") { group = ""; continue; }
    const tokens: string[] = line.match(/"[^"\\]*"|[^\s]+/gu) ?? [];
    const directive = group || tokens.shift();
    if (!directive || !["module", "go", "toolchain", "require", "replace", "exclude", "retract", "tool", "ignore", "godebug"].includes(directive)) return null;
    if (!group && tokens.length === 1 && tokens[0] === "(") {
      if (directive === "module") return null;
      group = directive;
      continue;
    }
    const argument = tokens[0]?.replace(/^"([^"\\]*)"$/u, "$1");
    if (directive === "module") {
      if (module || tokens.length !== 1 || !argument || !packagePath.test(argument)) return null;
      module = { name: argument, directory: posix.dirname(path), evidence: { path, startLine: index + 1, endLine: index + 1 },
        replace, requires };
    } else if (directive === "replace" || directive === "require") {
      if (!argument || !packagePath.test(argument)
        || directive === "replace" && !tokens.includes("=>")
        || directive === "require" && tokens.length !== 2) return null;
      if (directive === "require") requires.push(argument);
      else {
        const destination = tokens[tokens.indexOf("=>") + 1]?.replace(/^"([^"\x5c]*)"$/u, "$1");
        if (!destination) return null;
        replace.push({ name: argument, local: /^(?:\.{1,2}(?:\/|$)|\/|[A-Za-z]:)/u.test(destination) });
      }
    }
  }
  return group ? null : module;
}

function factsOf(file: ExtractedFile) {
  return file.languageFacts && "go" in file.languageFacts ? file.languageFacts as GoFacts : undefined;
}

function enclosing(directory: string, matches: (candidate: string) => boolean) {
  for (let cursor = directory; ; cursor = posix.dirname(cursor)) {
    if (matches(cursor)) return cursor;
    if (cursor === ".") return null;
  }
}

export function resolveGoModules(files: readonly ExtractedFile[], sources: ReadonlyMap<string, SourceFile>) {
  const manifests = new Map<string, GoManifest | null>();
  const packages = new Map<string, ExtractedFile[]>();
  for (const [path, source] of sources) {
    if (posix.basename(path) === "go.mod") manifests.set(posix.dirname(path), goManifest(source));
  }
  for (const file of files) {
    const path = file.coverage.path;
    const basename = posix.basename(path);
    if (!basename.endsWith(".go") || basename.endsWith("_test.go") || /^[_.]/u.test(basename)) continue;
    const directory = posix.dirname(path);
    const members = packages.get(directory) ?? [];
    members.push(file);
    packages.set(directory, members);
  }

  for (const file of files) {
    const facts = factsOf(file);
    if (!facts?.references.length) continue;
    const path = file.coverage.path;
    const from = posix.dirname(path);
    const nearest = enclosing(from, directory => manifests.has(directory));
    const manifest = nearest === null ? undefined : manifests.get(nearest);
    const workspace = enclosing(from, directory => sources.has(posix.join(directory, "go.work")));
    for (const entry of facts.references) {
      const reference = entry.reference!;
      if (!packagePath.test(reference)) {
        entry.reason = "Путь импорта Go не установлен";
        continue;
      }
      const replacement = manifest?.replace.find(({ name }) => withinPath(reference, name));
      if (!manifest || !withinPath(reference, manifest.name)) {
        if (replacement?.local) entry.reason = "Привязка импорта зависит от replace в go.mod";
        else if (manifest === null && reference.includes(".")) entry.reason = "Имя локального модуля в go.mod не установлено";
        else entry.external = true;
        continue;
      }
      const suffix = reference.slice(manifest.name.length).replace(/^\//u, "");
      if (suffix.split("/").some(part => part === "." || part === "..")) {
        entry.reason = "Недопустимый сегмент пути пакета Go";
        continue;
      }
      const directory = posix.join(manifest.directory, suffix);
      const members = (packages.get(directory) ?? []).map(factsOf);
      const names = new Set(members.map(member => member?.go.name));
      const owners = enclosing(directory, candidate => manifests.has(candidate));
      const internal = suffix.split("/").lastIndexOf("internal");
      const boundary = internal < 0 ? null : posix.join(manifest.directory, ...suffix.split("/").slice(0, internal));
      const name = members[0]?.go.name;
      const testImport = directory === from && !!name && facts.go.name === name + "_test" && path.endsWith("_test.go");
      entry.evidence = testImport && facts.go.packageLine ? [manifest.evidence, facts.go.packageLine] : [manifest.evidence];
      entry.reason = workspace !== null ? "Конфигурация рабочего пространства Go не установлена"
        : replacement ? "Привязка импорта зависит от replace в go.mod"
        : manifest.requires.some(prefix => withinPath(reference, prefix)) ? "В go.mod есть другой возможный модуль для этого импорта"
        : owners !== manifest.directory ? "Импорт относится к отдельно объявленному модулю Go"
        : boundary && boundary !== "." && !withinPath(from, boundary) ? "Пакет internal недоступен из этого каталога"
        : facts.go.conditional || members.some(member => !member || member.go.conditional) ? "Состав пакета Go зависит от неподтверждённого профиля сборки"
        : !name || names.size !== 1 || name === "main" ? "Локальный пакет Go не установлен однозначно"
        : directory === from && !testImport ? "Пакет Go не может импортировать себя"
        : undefined;
      if (!entry.reason) entry.target = { kind: "directory", path: directory };
    }
  }
}
