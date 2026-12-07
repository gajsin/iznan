import posix from "path-browserify";
import type { GraphGroup, GraphNode, SourceEvidence, StaticMap } from "../../domain/map-schema.js";
import { extractFiles } from "./extract.js";
import type { SourceFile } from "./extract.js";
import { fileNodeId, resolveRelations } from "./relations.js";
import type { ParserFor } from "./grammar.js";

export async function buildStaticMap(sources: readonly SourceFile[], emptyDirectories: string[], parserFor: ParserFor): Promise<StaticMap> {
  const files = await extractFiles(sources, parserFor);
  const evidence = new Map<string, SourceEvidence>();
  const groups = new Map<string, GraphGroup>();
  const nodes: GraphNode[] = [];

  function groupFor(path: string) {
    const folder = path.includes("/") ? path.split("/")[0] : "";
    const id = "group:" + folder;
    const group = groups.get(id) ?? { id, name: folder || "Корень проекта", memberIds: [] };
    groups.set(id, group);
    return group;
  }

  function remember({ path, startLine, endLine }: Omit<SourceEvidence, "id" | "source">): string {
    const id = "source:" + path + ":" + startLine + ":" + endLine;
    if (!evidence.has(id)) evidence.set(id, { id, path, startLine, endLine, source: sourceKind(path) });
    return id;
  }

  for (const file of files) {
    const path = file.coverage.path;
    const group = groupFor(path);
    const fileId = fileNodeId(path);
    nodes.push({
      id: fileId, kind: "file", name: posix.basename(path), path,
      evidenceIds: file.lineCount ? [remember({ path, startLine: 1, endLine: file.lineCount })] : [],
    });
    group.memberIds.push(fileId);
  }

  const relations = resolveRelations(files, emptyDirectories);
  for (const { where, ...node } of relations.nodes) {
    nodes.push({ ...node, evidenceIds: [...new Set(where.map(remember))] });
    groupFor(node.kind === "directory" ? node.path + "/" : node.path).memberIds.push(node.id);
  }
  const edges = relations.edges.map(({ source, target, kind, label, where, condition }, index) => ({
    id: "edge:" + (index + 1),
    source, target, kind, label, origin: "static" as const,
    ...(condition && { condition }),
    evidenceIds: [...new Set(where.map(remember))],
  }));
  const gaps = relations.gaps.map(({ source, kind, label, reason, where, condition }) => ({
    source, kind, reference: label, reason, evidenceIds: [...new Set(where.map(remember))],
    ...(condition && { condition }),
  }));
  const externals = relations.externals.map(({ source, kind, label, where }) => ({
    source, kind, reference: label, evidenceIds: [...new Set(where.map(remember))],
  }));

  return {
    ...(emptyDirectories.length ? { emptyDirectories } : {}),
    nodes, edges, gaps, externals,
    groups: [...groups.values()],
    evidence: [...evidence.values()],
    coverage: files.map((file) => file.coverage),
  };
}

function sourceKind(path: string): SourceEvidence["source"] {
  if (/(^|\/)(?:tests?|__tests__)(\/|$)|[._-](?:spec|test)\.[a-z]+$/iu.test(path)) return "test";
  if (/\.(?:toml|ya?ml|json|ini|conf|config\.[cm]?[jt]s)$/iu.test(path)) return "config";
  return "code";
}
