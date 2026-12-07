import { languageForPath } from "./languages.js";
import type { SourceEvidence, StaticMap } from "./map-schema.js";

type ProjectMarkdown = { name: string; snapshotId: string; sha256: string; createdAt: number; map: StaticMap };

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const serviceDirectories = new Set([".git", "node_modules", "__pycache__", ".venv"]);

function markdown(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;")
    .replace(/[\\`*_\[\]~|]/gu, "\\$&");
}

function mermaidLabel(value: string) {
  return value.replace(/[\u0000-\u001f\u007f"\\`[\]<>]/gu, " ").replace(/\s+/gu, " ").trim();
}

function codeSpan(value: string) {
  const text = value.replace(/[\u0000-\u001f\u007f]/gu, " ");
  let length = 1;
  for (const run of text.matchAll(/`+/gu)) length = Math.max(length, run[0].length + 1);
  const fence = "`".repeat(length);
  const pad = text.startsWith("`") || text.endsWith("`") || text.startsWith(" ") && text.endsWith(" ") && !!text.trim();
  return fence + (pad ? " " + text + " " : text || " ") + fence;
}

function lines(item: SourceEvidence) {
  return item.startLine === item.endLine ? String(item.startLine) : item.startLine + "–" + item.endLine;
}

function serviceRoot(path: string) {
  const parts = path.split("/");
  const index = parts.findIndex(part => serviceDirectories.has(part));
  return index === -1 ? null : parts.slice(0, index + 1).join("/") + "/";
}

function moduleOf(path: string) {
  const slash = path.indexOf("/");
  if (slash > 0) return path.slice(0, slash + 1);
  return "(корень)";
}

export function formatProjectMarkdown({ name, snapshotId, sha256, createdAt, map }: ProjectMarkdown): string {
  const nodes = new Map(map.nodes.map(node => [node.id, node]));
  const evidence = new Map(map.evidence.map(item => [item.id, item]));
  const pathFor = (id: string) => nodes.get(id)?.path ?? id;
  const firstEvidence = (ids: string[]) => ids.map(id => evidence.get(id)).find(item => item !== undefined);
  const items = new Map<string, { name: string; range: SourceEvidence | undefined }[]>();
  for (const node of map.nodes) {
    if (node.kind === "directory" || node.kind === "service") continue;
    const declarations = items.get(node.path) ?? [];
    if (node.kind !== "file") declarations.push({ name: node.name, range: firstEvidence(node.evidenceIds) });
    items.set(node.path, declarations);
  }
  const declarationCount = [...items.values()].reduce((count, values) => count + values.length, 0);
  const languages = [...new Set(map.coverage.flatMap(item => {
    const language = item.language ?? languageForPath(item.path);
    return language ? [language] : [];
  }))].sort(compare);
  const analyzed = map.coverage.filter(item => item.status === "analyzed").length;
  const externals = new Map<string, Set<string>>();
  for (const { source, reference } of map.externals ?? []) {
    const paths = externals.get(reference) ?? new Set<string>();
    paths.add(pathFor(source));
    externals.set(reference, paths);
  }
  const paths = [...items.keys(), ...(map.emptyDirectories ?? []).map(path => path.replace(/\/$/u, "") + "/")].sort(compare);
  const snapshotPaths = [...paths, ...map.coverage.map(item => item.path)];
  const firstPath = snapshotPaths[0] ?? "";
  const prefix = firstPath.slice(0, firstPath.indexOf("/") + 1);
  const archiveRoot = prefix && snapshotPaths.every(path => path.startsWith(prefix) && path !== prefix) ? prefix : "";
  function displayPath(path: string) {
    if (!archiveRoot) return path;
    if (path + "/" === archiveRoot) return ".";
    return path.startsWith(archiveRoot) ? path.slice(archiveRoot.length) : path;
  }

  const serviceCounts = new Map<string, number>();
  for (const item of map.coverage) {
    if (item.status !== "skipped" || item.reason !== "Служебный каталог") continue;
    const root = serviceRoot(displayPath(item.path));
    if (root) serviceCounts.set(root, (serviceCounts.get(root) ?? 0) + 1);
  }

  const moduleFileCounts = new Map<string, number>();
  for (const path of items.keys()) {
    const shown = displayPath(path);
    const service = serviceRoot(shown);
    if (service && serviceCounts.has(service)) continue;
    const mod = moduleOf(shown);
    moduleFileCounts.set(mod, (moduleFileCounts.get(mod) ?? 0) + 1);
  }
  const moduleLinks = new Map<string, Set<string>>();
  for (const edge of map.edges) {
    const from = moduleOf(displayPath(pathFor(edge.source)));
    const targetNode = nodes.get(edge.target);
    const targetShown = displayPath(pathFor(edge.target));
    const to = targetNode?.kind === "directory" && targetShown && targetShown !== "."
      ? moduleOf(targetShown + "/")
      : moduleOf(targetShown);
    if (from === to) continue;
    const targets = moduleLinks.get(from) ?? new Set<string>();
    targets.add(to);
    moduleLinks.set(from, targets);
  }
  const connectedModules = [...new Set([
    ...moduleLinks.keys(),
    ...[...moduleLinks.values()].flatMap(targets => [...targets]),
  ])].sort(compare);

  const result = [
    "# " + markdown(name), "",
    "Снимок " + markdown(snapshotId) + " · " + new Date(createdAt).toISOString() + " · SHA-256 " + markdown(sha256), "",
    ...(archiveRoot ? ["Корень архива: " + codeSpan(archiveRoot), ""] : []),
    "Языки: " + (languages.map(markdown).join(", ") || "не определены") + ".",
    "Файлов разобрано: " + analyzed + "/" + map.coverage.length + " · Объявлений: " + declarationCount
      + " · Связей: " + map.edges.length + " · Внешних зависимостей: " + externals.size + " · Пробелов: " + map.gaps.length, "",
  ];

  if (connectedModules.length >= 2 && connectedModules.length <= 25) {
    const ids = new Map(connectedModules.map((mod, index) => [mod, "m" + index]));
    result.push("## Обзор модулей", "", "```mermaid", "flowchart LR");
    for (const mod of connectedModules) {
      const count = moduleFileCounts.get(mod);
      const label = count ? `${mod} (${count})` : mod;
      result.push(`  ${ids.get(mod)}["${mermaidLabel(label)}"]`);
    }
    for (const from of [...moduleLinks.keys()].sort(compare)) {
      for (const to of [...moduleLinks.get(from)!].sort(compare)) {
        result.push(`  ${ids.get(from)} --> ${ids.get(to)}`);
      }
    }
    result.push("```", "");
  }

  result.push("## Структура и объявления", "");
  const structureEntries: { sortKey: string; line: string }[] = [];
  for (const path of paths) {
    const shown = displayPath(path);
    const service = serviceRoot(shown);
    if (service && serviceCounts.has(service)) continue;
    const declarations = items.get(path)?.sort((a, b) =>
      (a.range?.startLine ?? 0) - (b.range?.startLine ?? 0) || compare(a.name, b.name));
    const rendered = declarations?.map(item => codeSpan(item.name) + (item.range ? " (L" + lines(item.range).replace("–", "–L") + ")" : ""));
    structureEntries.push({
      sortKey: shown,
      line: "- " + codeSpan(shown) + (rendered?.length ? " — " + rendered.join(", ") : ""),
    });
  }
  for (const [service, count] of serviceCounts) {
    structureEntries.push({
      sortKey: service,
      line: "- " + codeSpan(service) + " — Служебный каталог (файлов: " + count + ")",
    });
  }
  for (const entry of structureEntries.sort((a, b) => compare(a.sortKey, b.sortKey))) {
    result.push(entry.line);
  }

  type Reference = { source: string; evidenceIds: string[] };
  const locate = (item: Reference) => {
    const path = pathFor(item.source);
    const location = item.evidenceIds.map(id => evidence.get(id)).find(range => range?.path === path) ?? firstEvidence(item.evidenceIds);
    return { path: location?.path ?? path, location };
  };
  function records<T extends Reference>(list: T[], describe: (item: T) => string) {
    return list.map(item => ({ ...locate(item), description: describe(item) }))
      .sort((a, b) => compare(a.path, b.path) || (a.location?.startLine ?? 0) - (b.location?.startLine ?? 0)
        || (a.location?.endLine ?? 0) - (b.location?.endLine ?? 0) || compare(a.description, b.description))
      .map(({ path, location, description }) => "- " + codeSpan(displayPath(path) + (location ? ":" + lines(location) : "")) + description);
  }
  result.push("", "## Подтверждённые связи", "");
  const edgeGroups = new Map<string, {
    path: string;
    description: string;
    ranges: Map<string, { startLine: number; endLine: number }>;
  }>();
  for (const edge of map.edges) {
    const { path, location } = locate(edge);
    const shownPath = displayPath(path);
    const target = nodes.get(edge.target);
    const targetName = target && target.kind !== "file" && target.kind !== "directory" ? " · " + codeSpan(target.name) : "";
    const description = " → " + codeSpan(displayPath(pathFor(edge.target)) || ".") + targetName + " (" + edge.kind + ")";
    const key = shownPath + "\0" + description;
    const group = edgeGroups.get(key) ?? { path: shownPath, description, ranges: new Map() };
    if (location) group.ranges.set(lines(location), { startLine: location.startLine, endLine: location.endLine });
    edgeGroups.set(key, group);
  }
  const groupedEdges = [...edgeGroups.values()].map(group => {
    const sortedRanges = [...group.ranges.entries()].sort(([, a], [, b]) => a.startLine - b.startLine || a.endLine - b.endLine);
    return {
      path: group.path,
      description: group.description,
      firstStart: sortedRanges[0]?.[1].startLine ?? 0,
      firstEnd: sortedRanges[0]?.[1].endLine ?? 0,
      lineList: sortedRanges.map(([label]) => label).join(", "),
    };
  }).sort((a, b) => compare(a.path, b.path) || a.firstStart - b.firstStart || a.firstEnd - b.firstEnd || compare(a.description, b.description));
  for (const entry of groupedEdges) {
    result.push("- " + codeSpan(entry.path + (entry.lineList ? ":" + entry.lineList : "")) + entry.description);
  }
  if (!map.edges.length) result.push("Подтверждённых связей нет.");
  if (externals.size) {
    result.push("", "## Внешние зависимости", "");
    for (const reference of [...externals.keys()].sort(compare)) {
      result.push("- " + codeSpan(reference) + " (файлов: " + externals.get(reference)!.size + ")");
    }
  }

  result.push("", "## Охват и пробелы", "");
  const statuses = [
    ["partial", "Частично разобрано"], ["unsupported", "Неподдержанный формат"],
    ["syntax-error", "Ошибки синтаксиса"], ["skipped", "Пропущено"],
  ] as const;
  result.push(statuses.map(([status, title]) =>
    title + ": " + map.coverage.filter(item => item.status === status).length).join(" · ") + ".");
  const unreadEntries: { sortKey: string; line: string }[] = [];
  for (const { path, reason, status } of map.coverage) {
    if (status !== "syntax-error" && status !== "skipped") continue;
    const shown = displayPath(path);
    const service = status === "skipped" && reason === "Служебный каталог" ? serviceRoot(shown) : null;
    if (service && serviceCounts.has(service)) continue;
    unreadEntries.push({
      sortKey: shown,
      line: "- " + codeSpan(shown) + " — " + markdown(reason ?? (status === "syntax-error" ? "Ошибка синтаксиса" : "Файл пропущен")),
    });
  }
  for (const [service, count] of serviceCounts) {
    unreadEntries.push({
      sortKey: service,
      line: "- " + codeSpan(service) + " — Служебный каталог (файлов: " + count + ")",
    });
  }
  if (unreadEntries.length || map.gaps.length) result.push("");
  for (const entry of unreadEntries.sort((a, b) => compare(a.sortKey, b.sortKey))) {
    result.push(entry.line);
  }
  for (const record of records(map.gaps, item => " — " + codeSpan(item.reference) + ". " + markdown(item.reason))) {
    result.push(record);
  }
  return result.join("\n") + "\n";
}
