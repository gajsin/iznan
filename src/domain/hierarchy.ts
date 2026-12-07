import type { GraphNode, StaticMap } from "./map-schema.js";

export type ArchitectureGraph = Pick<StaticMap, "nodes" | "edges" | "groups" | "emptyDirectories">;

export type MapNodeItem = {
  id: string;
  name: string;
  kind: GraphNode["kind"] | "group";
  path?: string;
  evidenceIds: string[];
  meta?: string;
  external?: boolean;
};

export type ExplorerGroup = {
  id: string;
  name: string;
  path: string;
  parentId: string | null;
  children: ExplorerGroup[];
  items: (GraphNode & { meta?: string })[];
};

export type Directory = Omit<ExplorerGroup, "children"> & {
  rootId: string;
  members: GraphNode[];
  children: Directory[];
};

function buildHierarchy(map: ArchitectureGraph) {
  const nodes = new Map(map.nodes.map((node) => [node.id, node]));
  const files = new Map<string, GraphNode>();
  const symbolCounts = new Map<string, number>();
  for (const node of map.nodes) {
    if (node.kind === "file") files.set(node.path, node);
    if (node.kind === "function" || node.kind === "class" || node.kind === "field") {
      symbolCounts.set(node.path, (symbolCounts.get(node.path) ?? 0) + 1);
    }
  }

  const roots: Directory[] = [];
  const directories = new Map<string, Directory>();
  const paths = new Map<string, Directory>();
  const containing = new Map<string, Directory>();
  function add(id: string, name: string, path: string, parent?: Directory): Directory {
    const directory: Directory = {
      id, name, path, parentId: parent?.id ?? null, rootId: parent?.rootId ?? id, members: [], items: [], children: [],
    };
    (parent?.children ?? roots).push(directory);
    directories.set(id, directory);
    paths.set(path, directory);
    return directory;
  }

  function ensureDirectory(path: string): Directory {
    const existing = paths.get(path);
    if (existing) return existing;
    const slash = path.lastIndexOf("/");
    const parent = slash === -1 ? undefined : ensureDirectory(path.slice(0, slash));
    return add("group:" + path, path.slice(slash + 1) || "Корень проекта", path, parent);
  }

  function place(node: GraphNode, directory: Directory) {
    directory.members.push(node);
    containing.set(node.id, directory);
    if (node.kind === "directory") return;
    const count = symbolCounts.get(node.path);
    if (node.kind === "file" || node.kind === "storage" || !files.has(node.path)) {
      let meta: string | undefined;
      if (node.kind === "storage") meta = "БД";
      if (node.kind === "file" && count) meta = String(count);
      directory.items.push({ ...node, meta });
    }
  }

  function containingPath(node: GraphNode) {
    if (node.kind === "directory") return node.path;
    return node.path.slice(0, Math.max(0, node.path.lastIndexOf("/")));
  }

  // Stored groups carry the public IDs of the original overview. New directory
  // levels are derived from the same paths for both legacy and current snapshots.
  for (const group of map.groups) {
    const members = group.memberIds.flatMap((id) => nodes.get(id) ?? []);
    const firstPath = members[0]?.path ?? "";
    const slash = firstPath.indexOf("/");
    const rootPath = slash === -1 ? (members[0]?.kind === "directory" ? firstPath : "") : firstPath.slice(0, slash);
    const root = add(group.id, group.name, rootPath);
    for (const node of members) {
      if (containing.has(node.id)) continue;
      const parentPath = containingPath(node);
      place(node, parentPath === rootPath ? root : ensureDirectory(parentPath));
    }
  }
  for (const node of map.nodes) {
    if (!containing.has(node.id)) {
      place(node, ensureDirectory(containingPath(node)));
    }
  }
  for (const path of map.emptyDirectories ?? []) ensureDirectory(path);
  for (const directory of directories.values()) {
    directory.children.sort((a, b) => a.name.localeCompare(b.name));
    directory.items.sort((a, b) => a.name.localeCompare(b.name));
  }
  return { roots, directories, containing, nodes, files, symbolCounts };
}

type Hierarchy = ReturnType<typeof buildHierarchy>;
const snapshots = new WeakMap<ArchitectureGraph, Hierarchy>();

export function hierarchy(map: ArchitectureGraph): Hierarchy {
  let value = snapshots.get(map);
  if (!value) {
    value = buildHierarchy(map);
    snapshots.set(map, value);
  }
  return value;
}

export function listExplorerGroups(map: ArchitectureGraph): ExplorerGroup[] {
  return hierarchy(map).roots;
}

export function findExplorerGroup(map: ArchitectureGraph, id: string): ExplorerGroup | undefined {
  return hierarchy(map).directories.get(id);
}

export function explorerAncestors(map: ArchitectureGraph, id: string): ExplorerGroup[] {
  const { directories } = hierarchy(map);
  const chain: ExplorerGroup[] = [];
  let group = directories.get(id);
  while (group) {
    chain.push(group);
    group = group.parentId === null ? undefined : directories.get(group.parentId);
  }
  return chain.reverse();
}

export function* subtree(group: Directory): Generator<Directory> {
  yield group;
  for (const child of group.children) yield* subtree(child);
}

export function* directoryMembers(group: Directory): Generator<GraphNode> {
  for (const directory of subtree(group)) yield* directory.members;
}
