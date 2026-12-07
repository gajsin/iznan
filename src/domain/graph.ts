import type { FileCoverage, GraphEdge, GraphNode, ProfileCondition } from "./map-schema.js";
import { languageForPath } from "./languages.js";
import { directoryMembers, hierarchy, subtree } from "./hierarchy.js";
import type { ArchitectureGraph, Directory, MapNodeItem } from "./hierarchy.js";

export { explorerAncestors, findExplorerGroup, listExplorerGroups } from "./hierarchy.js";
export type { ArchitectureGraph, ExplorerGroup, MapNodeItem } from "./hierarchy.js";
export type GraphLink = { id: string; source: string; target: string; relations: GraphEdge[] };

export type MapScope =
  | { level: "overview" }
  | { level: "group"; groupId: string }
  | { level: "file"; groupId: string; fileId: string };

type ProjectedMap = {
  scope: MapScope;
  items: MapNodeItem[];
  links: GraphLink[];
  highlightedIds: ReadonlySet<string>;
  traceEdgeIds: ReadonlySet<string>;
  truncated: boolean;
  totalCount: number;
  hiddenIsolatedCount?: number;
};

type SearchMatch = {
  node: GraphNode;
  groupId: string;
  fileId: string | null;
};

export function graphLinks(map: ArchitectureGraph, detailed: boolean, visible: ReadonlySet<string>): GraphLink[] {
  const { containing } = hierarchy(map);
  return collectLinks(map.edges, (id) => detailed ? id : containing.get(id)?.rootId, detailed, visible);
}

function collectLinks(edges: GraphEdge[], owner: (id: string) => string | undefined, detailed: boolean, visible?: ReadonlySet<string>) {
  const links = new Map<string, GraphLink>();
  for (const edge of edges) {
    const source = owner(edge.source);
    const target = owner(edge.target);
    if (!source || !target || (!detailed && source === target)) continue;
    if (visible && (!visible.has(source) || !visible.has(target))) continue;
    const id = detailed ? edge.id : JSON.stringify([source, target]);
    const link = links.get(id);
    if (link) link.relations.push(edge);
    else links.set(id, { id, source, target, relations: [edge] });
  }
  return [...links.values()];
}

export function projectMapScope(
  map: ArchitectureGraph,
  requested: MapScope,
  options?: { filter?: string; trace?: GraphPath | null; limit?: number; onlyConnected?: boolean; keepNodeId?: string | null },
): ProjectedMap {
  const filter = options?.filter?.trim().toLowerCase() ?? "";
  const trace = options?.trace ?? null;
  const limit = options?.limit ?? 48;
  const onlyConnected = options?.onlyConnected ?? false;
  const keepNodeId = options?.keepNodeId ?? null;
  const tracedNodes = new Set(trace?.nodeIds);
  const traceEdgeIds = new Set(trace?.edgeIds);
  const { nodes: byId, directories } = hierarchy(map);

  if (requested.level === "file") {
    const focal = byId.get(requested.fileId);
    if (focal) {
      return projectFileLevel(map, requested, focal, byId, tracedNodes, traceEdgeIds, filter, limit, onlyConnected, keepNodeId);
    }
  }

  if (requested.level === "group" || requested.level === "file") {
    const group = directories.get(requested.groupId);
    if (group) {
      return projectGroupLevel(map, group, tracedNodes, traceEdgeIds, filter, limit, onlyConnected, keepNodeId);
    }
  }

  return projectOverviewLevel(map, tracedNodes, traceEdgeIds, filter, limit);
}

export function searchMapNodes(map: ArchitectureGraph, query: string, limit = 12): SearchMatch[] {
  const term = query.trim().toLowerCase();
  if (!term) return [];
  const { containing, files } = hierarchy(map);
  const matches: { match: SearchMatch; rank: number }[] = [];
  for (const node of map.nodes) {
    const name = node.name.toLowerCase();
    const path = node.path.toLowerCase();
    if (term.length === 1 && name !== term && path !== term) continue;
    if (!name.includes(term) && !path.includes(term)) continue;
    const exact = name === term || path === term ? 0 : name.startsWith(term) ? 1 : 2;
    const kindRank = node.kind === "file" ? 0 : node.kind === "storage" ? 1 : 2;
    matches.push({
      match: {
        node,
        groupId: containing.get(node.id)!.id,
        fileId: files.get(node.path)?.id ?? null,
      },
      rank: exact * 10 + kindRank,
    });
  }
  return matches
    .sort((a, b) => a.rank - b.rank || a.match.node.name.localeCompare(b.match.node.name))
    .slice(0, limit)
    .map(({ match }) => match);
}

export type GraphSummary = {
  languages: string[];
  filesCount: number;
  symbolsCount: number;
  edgesCount: number;
  entryFiles: { id: string; name: string; path: string; groupId: string; linksCount: number }[];
};

export function summarizeGraph(map: ArchitectureGraph, coverage: readonly (string | Pick<FileCoverage, "path" | "language">)[] = []): GraphSummary {
  const { containing, files, nodes } = hierarchy(map);
  const languageSet = new Set<string>();
  let symbolsCount = 0;

  const covered = new Set<string>();
  for (const item of coverage) {
    const path = typeof item === "string" ? item : item.path;
    covered.add(path);
    const lang = (typeof item !== "string" && item.language) || languageForPath(path);
    if (lang) languageSet.add(lang);
  }

  for (const node of map.nodes) {
    const lang = !covered.has(node.path) && languageForPath(node.path);
    if (lang) languageSet.add(lang);
    if (node.kind === "function" || node.kind === "class" || node.kind === "field") {
      symbolsCount++;
    }
  }

  const degree = new Map<string, number>();
  for (const edge of map.edges) {
    const s = files.get(nodes.get(edge.source)?.path ?? "")?.id;
    const t = files.get(nodes.get(edge.target)?.path ?? "")?.id;
    if (s) degree.set(s, (degree.get(s) ?? 0) + 1);
    if (t && t !== s) degree.set(t, (degree.get(t) ?? 0) + 1);
  }

  const entryFiles = [...files.values()].filter((node) => degree.has(node.id))
    .map((node) => ({
      id: node.id,
      name: node.name,
      path: node.path,
      groupId: containing.get(node.id)!.id,
      linksCount: degree.get(node.id)!,
    }))
    .sort((a, b) => b.linksCount - a.linksCount || a.path.localeCompare(b.path))
    .slice(0, 6);

  return {
    languages: [...languageSet],
    filesCount: Math.max(coverage.length, files.size),
    symbolsCount,
    edgesCount: map.edges.length,
    entryFiles,
  };
}

export function findGroupForNode(map: ArchitectureGraph, nodeId: string): string {
  return hierarchy(map).containing.get(nodeId)?.id ?? "";
}

export function findFileForNode(map: ArchitectureGraph, nodeId: string): string | null {
  const { nodes, files } = hierarchy(map);
  const node = nodes.get(nodeId);
  return node ? files.get(node.path)?.id ?? null : null;
}

function directoryItem(group: Directory): MapNodeItem {
  return { id: group.id, name: group.name, path: group.path, kind: "group", evidenceIds: [] };
}

function projectOverviewLevel(
  map: ArchitectureGraph,
  tracedNodes: ReadonlySet<string>,
  traceEdgeIds: ReadonlySet<string>,
  filter: string,
  limit: number,
): ProjectedMap {
  const { roots, containing, directories } = hierarchy(map);
  const degree = new Map<string, number>();
  for (const edge of map.edges) {
    const source = containing.get(edge.source)?.rootId;
    const target = containing.get(edge.target)?.rootId;
    if (source) degree.set(source, (degree.get(source) ?? 0) + 1);
    if (target && target !== source) degree.set(target, (degree.get(target) ?? 0) + 1);
  }
  const matchingRoots = new Set<string>();
  if (filter) {
    for (const directory of directories.values()) {
      if (directory.path.toLowerCase().includes(filter) || directory.name.toLowerCase().includes(filter)) {
        matchingRoots.add(directory.rootId);
      }
    }
  }
  const matching: MapNodeItem[] = [];
  for (const group of roots) {
    let count = 0;
    let files = 0;
    let symbols = 0;
    let matches = !filter || matchingRoots.has(group.id);
    for (const node of directoryMembers(group)) {
      count++;
      if (node.kind === "file") files++;
      if (node.kind === "function" || node.kind === "class" || node.kind === "field") symbols++;
      if (!matches && [node.name, node.path].some((value) => value.toLowerCase().includes(filter))) matches = true;
    }
    if (matches) {
      const parts = files ? `${files} ф · ${symbols} с` : `${count} эл`;
      matching.push({ ...directoryItem(group), meta: `${parts} · ${degree.get(group.id) ?? 0} св` });
    }
  }
  const items = matching.slice(0, limit);
  const visible = new Set(items.map(({ id }) => id));
  const links = graphLinks(map, false, visible);
  const highlightedIds = new Set<string>();
  for (const id of tracedNodes) {
    const root = containing.get(id)?.rootId;
    if (root) highlightedIds.add(root);
  }
  return {
    scope: { level: "overview" }, items, links, highlightedIds, traceEdgeIds,
    truncated: matching.length > items.length, totalCount: matching.length,
  };
}

function projectGroupLevel(
  map: ArchitectureGraph,
  group: Directory,
  tracedNodes: ReadonlySet<string>,
  traceEdgeIds: ReadonlySet<string>,
  filter: string,
  limit: number,
  onlyConnected: boolean,
  keepNodeId: string | null,
): ProjectedMap {
  const { files, symbolCounts } = hierarchy(map);
  const levelNodes = [
    ...group.children.map(directoryItem),
    ...group.items.map((item) => ({
      ...item,
      meta: item.kind === "file" ? (item.meta ? item.meta + " симв." : "файл") : nodeKindLabel(item.kind),
    })),
  ];
  const owners = new Map<string, string>();
  const matchingOwners = new Set<string>();
  function track(node: GraphNode, owner: string) {
    owners.set(node.id, owner);
    if (filter && [node.name, node.path].some((value) => value.toLowerCase().includes(filter))) matchingOwners.add(owner);
  }
  for (const child of group.children) {
    for (const directory of subtree(child)) {
      if (filter && directory.path.toLowerCase().includes(filter)) matchingOwners.add(child.id);
      for (const node of directory.members) track(node, child.id);
    }
  }
  for (const node of group.members) {
    track(node, node.kind === "storage" ? node.id : files.get(node.path)?.id ?? node.id);
  }
  const keepOwner = keepNodeId ? owners.get(keepNodeId) : null;
  const rawLinks = collectLinks(map.edges, (id) => owners.get(id), false);
  const connected = new Set(rawLinks.flatMap(({ source, target }) => [source, target]));
  const highlightedIds = new Set<string>();
  for (const id of tracedNodes) {
    const owner = owners.get(id);
    if (owner) highlightedIds.add(owner);
  }
  const matching = filter
    ? levelNodes.filter((item) => matchingOwners.has(item.id) || (item.path ?? item.name).toLowerCase().includes(filter))
    : levelNodes;

  const connectedSubset =
    onlyConnected && !filter && matching.length > 12
      ? matching.filter(({ id }) => id === keepOwner || connected.has(id) || highlightedIds.has(id))
      : [];
  const scopedMatching = connectedSubset.length > 0 ? connectedSubset : matching;
  const hiddenIsolatedCount = connectedSubset.length > 0 ? matching.length - connectedSubset.length : 0;

  const prioritized = [...scopedMatching].sort((a, b) => {
    const score = (item: MapNodeItem) =>
      (item.id === keepOwner ? 8 : 0) +
      (highlightedIds.has(item.id) ? 4 : 0) +
      (connected.has(item.id) ? 2 : 0) +
      ((symbolCounts.get(item.path ?? "") ?? 0) > 0 ? 1 : 0);
    return score(b) - score(a) || a.name.localeCompare(b.name);
  });

  const items = prioritized.slice(0, limit);
  const visible = new Set(items.map(({ id }) => id));
  const links = rawLinks.filter(({ source, target }) => visible.has(source) && visible.has(target));

  return {
    scope: { level: "group", groupId: group.id },
    items,
    links,
    highlightedIds,
    traceEdgeIds,
    truncated: scopedMatching.length > items.length,
    totalCount: scopedMatching.length,
    hiddenIsolatedCount,
  };
}

function projectFileLevel(
  map: ArchitectureGraph,
  requested: { level: "file"; groupId: string; fileId: string },
  focal: GraphNode,
  byId: ReadonlyMap<string, GraphNode>,
  tracedNodes: ReadonlySet<string>,
  traceEdgeIds: ReadonlySet<string>,
  filter: string,
  limit: number,
  onlyConnected: boolean,
  keepNodeId: string | null,
): ProjectedMap {
  const internalNodes =
    focal.kind === "file"
      ? map.nodes.filter((node) => node.path === focal.path)
      : [focal];
  const internalIds = new Set(internalNodes.map(({ id }) => id));

  const touchedEdges = map.edges.filter(
    (edge) => internalIds.has(edge.source) || internalIds.has(edge.target),
  );

  const neighborIds = new Set<string>();
  const connectedInternal = new Set<string>();
  for (const edge of touchedEdges) {
    if (internalIds.has(edge.source) && !internalIds.has(edge.target)) {
      connectedInternal.add(edge.source);
      neighborIds.add(edge.target);
    } else if (internalIds.has(edge.target) && !internalIds.has(edge.source)) {
      connectedInternal.add(edge.target);
      neighborIds.add(edge.source);
    } else if (internalIds.has(edge.source) && internalIds.has(edge.target)) {
      connectedInternal.add(edge.source);
      connectedInternal.add(edge.target);
    }
  }

  const allItems: MapNodeItem[] = [
    ...internalNodes.map((node) => ({
      id: node.id,
      name: node.name,
      kind: node.kind,
      path: node.path,
      evidenceIds: node.evidenceIds,
      meta: node.id === focal.id ? "выбранный файл" : nodeKindLabel(node.kind),
    })),
    ...[...neighborIds].flatMap((id) => {
      const node = byId.get(id);
      if (!node) return [];
      return [{
        id: node.id,
        name: node.name,
        kind: node.kind,
        path: node.path,
        evidenceIds: node.evidenceIds,
        meta: node.path,
        external: true,
      }];
    }),
  ];

  const matching = filter
    ? allItems.filter(
        (item) =>
          item.id === focal.id ||
          [item.name, item.path].some((value) => value?.toLowerCase().includes(filter)),
      )
    : allItems;

  const connectedSubset =
    onlyConnected && !filter && matching.length > 10
      ? matching.filter(
          (item) =>
            item.id === focal.id ||
            item.id === keepNodeId ||
            item.external ||
            connectedInternal.has(item.id) ||
            tracedNodes.has(item.id),
        )
      : [];
  const scopedMatching = connectedSubset.length > 0 ? connectedSubset : matching;
  const hiddenIsolatedCount = connectedSubset.length > 0 ? matching.length - connectedSubset.length : 0;

  const prioritized = [...scopedMatching].sort((a, b) => {
    const score = (item: MapNodeItem) =>
      (item.id === focal.id ? 100 : 0) +
      (item.id === keepNodeId ? 50 : 0) +
      (tracedNodes.has(item.id) ? 20 : 0) +
      (connectedInternal.has(item.id) || item.external ? 10 : 0) +
      (item.kind === "storage" ? 5 : 0);
    return score(b) - score(a) || a.name.localeCompare(b.name);
  });

  const items = prioritized.slice(0, limit);
  const visible = new Set(items.map(({ id }) => id));
  const links = graphLinks(map, true, visible);
  const highlightedIds = new Set<string>([...tracedNodes].filter((id) => visible.has(id)));

  return {
    scope: requested,
    items,
    links,
    highlightedIds,
    traceEdgeIds,
    truncated: scopedMatching.length > items.length,
    totalCount: scopedMatching.length,
    hiddenIsolatedCount,
  };
}

function nodeKindLabel(kind: GraphNode["kind"]) {
  switch (kind) {
    case "file":
      return "файл";
    case "function":
      return "функция";
    case "class":
      return "класс";
    case "field":
      return "поле";
    case "service":
      return "сервис";
    case "storage":
      return "хранилище";
    case "directory":
      return "каталог";
  }
}

export type GraphPath = {
  nodeIds: string[];
  edgeIds: string[];
};

type PathProfiles = ReadonlyMap<string, readonly string[]>;
type PathStep = { node: string; profiles: PathProfiles; previous?: PathStep; edgeId?: string };

function restrictProfiles(current: PathProfiles, condition?: ProfileCondition): PathProfiles | null {
  if (!condition) return current;
  const previous = current.get(condition.scope);
  const allowed = previous ? previous.filter(profile => condition.profiles.includes(profile)) : condition.profiles;
  if (!allowed.length) return null;
  return previous?.length === allowed.length ? current : new Map(current).set(condition.scope, allowed);
}

// A route reaching the same node with fewer constraints can use every remaining edge of the stricter route.
function coversProfiles(existing: PathProfiles, candidate: PathProfiles) {
  for (const [scope, profiles] of existing) {
    const allowed = candidate.get(scope);
    if (!allowed || !allowed.every(profile => profiles.includes(profile))) return false;
  }
  return true;
}

export function findStaticPath(
  map: ArchitectureGraph,
  sourceId: string,
  targetId: string,
): GraphPath | null {
  const { nodes, directories } = hierarchy(map);
  const members = (id: string) => {
    const group = directories.get(id);
    if (group) return Array.from(directoryMembers(group), (node) => node.id);
    return nodes.has(id) ? [id] : [];
  };

  const starts = members(sourceId);
  const targets = new Set(members(targetId));
  if (!starts.length || !targets.size) return null;
  // A directory can contain the other endpoint. Distinct endpoints still require a real edge.
  if (sourceId === targetId) return { nodeIds: [starts[0]], edgeIds: [] };

  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of map.edges) {
    if (edge.origin !== "static" || !nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    const edges = outgoing.get(edge.source) ?? [];
    edges.push(edge);
    outgoing.set(edge.source, edges);
  }

  const queue: PathStep[] = [];
  const visited = new Map<string, PathProfiles[]>();
  for (const node of new Set(starts)) {
    const profiles = restrictProfiles(new Map(), nodes.get(node)?.condition);
    if (!profiles) continue;
    queue.push({ node, profiles });
    visited.set(node, [profiles]);
  }
  for (let i = 0; i < queue.length; i++) {
    const step = queue[i];
    for (const edge of outgoing.get(step.node) ?? []) {
      const throughEdge = restrictProfiles(step.profiles, edge.condition);
      const profiles = throughEdge && restrictProfiles(throughEdge, nodes.get(edge.target)?.condition);
      if (!profiles) continue;
      const next = { node: edge.target, profiles, previous: step, edgeId: edge.id };
      if (targets.has(edge.target)) return restorePath(next);
      const seen = visited.get(edge.target) ?? [];
      if (seen.some(existing => coversProfiles(existing, profiles))) continue;
      visited.set(edge.target, [...seen.filter(existing => !coversProfiles(profiles, existing)), profiles]);
      queue.push(next);
    }
  }
  return null;
}

function restorePath(last: PathStep): GraphPath {
  const nodeIds: string[] = [];
  const edgeIds: string[] = [];
  for (let step: PathStep | undefined = last; step; step = step.previous) {
    nodeIds.push(step.node);
    if (step.edgeId !== undefined) edgeIds.push(step.edgeId);
  }
  return { nodeIds: nodeIds.reverse(), edgeIds: edgeIds.reverse() };
}
