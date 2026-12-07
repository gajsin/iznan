import posix from "path-browserify";
import { syntaxForPath } from "../../domain/languages.js";
import type { FileCoverage, GraphEdge, GraphNode, ProfileCondition } from "../../domain/map-schema.js";
import type { Declaration, PhysicalRange } from "./language-facts.js";
import type { ExtractedFile } from "./extract.js";

type Relation = { source: string; kind: GraphEdge["kind"]; label: string; where: PhysicalRange[]; condition?: ProfileCondition };
type ResolvedRelation = Relation & { target: string };
type UnresolvedRelation = Relation & { reason: string };
type LocatedNode = Omit<GraphNode, "evidenceIds"> & { where: PhysicalRange[] };

export const fileNodeId = (path: string) => "file:" + path;
const symbolNodeId = (path: string, symbol: Declaration) =>
  "symbol:" + path + ":" + symbol.line + ":" + symbol.column + ":" + symbol.name;

export function resolveRelations(files: readonly ExtractedFile[], emptyDirectories: readonly string[] = []) {
  const byPath = new Map(files.map(file => [file.coverage.path, file]));
  const edges: ResolvedRelation[] = [];
  const gaps: UnresolvedRelation[] = [];
  const externals: Relation[] = [];
  const nodes: LocatedNode[] = [];
  const declarations = new Map<string, LocatedNode | null>();
  const directories = new Set<string>(["."]);
  function addDirectory(path: string) {
    while (!directories.has(path)) {
      directories.add(path);
      path = posix.dirname(path);
    }
  }
  for (const path of emptyDirectories) addDirectory(path);
  for (const [path, file] of byPath) {
    addDirectory(posix.dirname(path));
    for (const declaration of file.languageFacts.declarations) {
      const node: LocatedNode = { id: symbolNodeId(path, declaration), kind: declaration.kind, name: declaration.name,
        path, where: [locate(path, declaration)] };
      nodes.push(node);
      const { key } = declaration;
      if (key) declarations.set(key, declarations.has(key) ? null : node);
    }
  }
  const linkedDirectories = new Set<string>();
  for (const [path, file] of byPath) {
    for (const reference of file.languageFacts.references) {
      const owner = reference.sourceKey ? declarations.get(reference.sourceKey) : undefined;
      const relation = { source: owner?.id ?? fileNodeId(path), kind: reference.kind, label: reference.label,
        where: [locate(path, reference), ...(reference.evidence ?? [])], condition: reference.condition };
      if (reference.external) {
        externals.push({ ...relation, label: reference.reference ?? reference.label });
        continue;
      }
      if (reference.sourceKey && (!owner || owner.path !== path && reference.kind !== "references")) {
        gaps.push({ ...relation, source: fileNodeId(path), reason: "Объявление, содержащее ссылку, не установлено" });
        continue;
      }
      if (owner && reference.kind === "references") relation.where.push(...owner.where);
      const lookup = reference.target;
      let target: string | undefined;
      let reason = reference.reason;
      if (lookup?.kind === "files") {
        const paths = [...new Set(lookup.paths)].filter((candidate) => byPath.has(candidate));
        if (paths.length > 1) reason = "В снимке несколько возможных файлов";
        if (paths.length === 1) {
          const { coverage } = byPath.get(paths[0])!;
          if (coverage.status === "skipped" && !isBinaryAsset(coverage)) reason = coverage.reason ?? "Текст целевого файла недоступен";
          else target = fileNodeId(paths[0]);
        }
      } else if (lookup?.kind === "declaration") {
        const declaration = declarations.get(lookup.key);
        if (declaration === null) reason = "Однозначное объявление не установлено";
        if (declaration) {
          target = lookup.asFile ? fileNodeId(declaration.path) : declaration.id;
          relation.where.push(...declaration.where);
        }
      } else if (lookup?.kind === "directory") {
        const path = lookup.path.replace(/\/+$/u, "") || ".";
        if (directories.has(path)) {
          const folder = path === "." ? "" : path;
          target = "directory:" + folder;
          if (!linkedDirectories.has(target)) {
            nodes.push({ id: target, kind: "directory", path: folder, name: posix.basename(folder) || "Корень проекта", where: [] });
            linkedDirectories.add(target);
          }
        }
      }
      if (target) edges.push({ ...relation, target });
      else gaps.push({ ...relation, reason: reason ?? "Цель не разрешена внутри снимка" });
    }
  }
  return { edges, gaps, externals, nodes };
}

function locate(path: string, range: { line: number; endLine: number }): PhysicalRange {
  return { path, startLine: range.line, endLine: range.endLine };
}

function isBinaryAsset({ path, reason }: FileCoverage) {
  return reason === "Файл не является читаемым UTF-8" && syntaxForPath(path) === undefined;
}
