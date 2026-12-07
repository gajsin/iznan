import { describe, expect, it } from "vitest";
import tokens from "../design-system/tokens.json" with { type: "json" };
import {
  findFileForNode,
  findGroupForNode,
  findExplorerGroup,
  explorerAncestors,
  findStaticPath,
  listExplorerGroups,
  projectMapScope,
  searchMapNodes,
  summarizeGraph,
  type ArchitectureGraph,
} from "../src/domain/graph.js";
import type { GraphEdge, GraphNode } from "../src/domain/map-schema.js";
import { layoutArchitecture } from "../src/ui/architecture-map.js";

function node(id: string, kind: GraphNode["kind"], name: string, path: string): GraphNode {
  return { id, kind, name, path, evidenceIds: [] };
}

function edge(
  id: string,
  source: string,
  target: string,
  kind: GraphEdge["kind"] = "calls",
): GraphEdge {
  return { id, kind, source, target, label: id, origin: "static", evidenceIds: [] };
}

describe("hierarchical map projection", () => {
  it.each(["inherits", "implements", "references"] as const)("сохраняет направление и вид связи %s при поиске пути", (kind) => {
    const nodeKind = kind === "references" ? "storage" : "class";
    const nodes = [node("derived", nodeKind, "Derived", "derived"), node("base", nodeKind, "Base", "base")];
    const relation = edge("type-relation", "derived", "base", kind);
    const map = { nodes, groups: [], edges: [relation] };
    expect(findStaticPath(map, "derived", "base")).toEqual({
      nodeIds: ["derived", "base"], edgeIds: [relation.id],
    });
    expect(findStaticPath(map, "base", "derived")).toBeNull();
  });

  it("сохраняет совместимый профиль по всей цепочке, включая альтернативный маршрут к тому же узлу", () => {
    const nodes = ["a", "b", "c", "d"].map(id => node(id, "function", id, "code.cs"));
    const debug = { scope: "C#", profiles: ["App/Debug"] };
    const release = { scope: "C#", profiles: ["App/Release"] };
    const map = { nodes, groups: [], edges: [
      { ...edge("debug", "a", "b"), condition: debug },
      { ...edge("release", "b", "c"), condition: release },
    ] };
    expect(findStaticPath(map, "a", "c")).toBeNull();
    const compatible = { ...map, edges: [...map.edges,
      { ...edge("detour", "a", "d"), condition: release }, edge("join", "d", "b")] };
    expect(findStaticPath(compatible, "a", "c")?.edgeIds).toEqual(["detour", "join", "release"]);
    const hiddenNode = { ...compatible, nodes: nodes.map(n => n.id === "d" ? { ...n, condition: debug } : n) };
    expect(findStaticPath(hiddenNode, "a", "c")).toBeNull();
  });

  it("projects immediate directories and preserves evidence of the actual relations between them", () => {
    const nodes = [
      node("a", "file", "same.xyz", "bundle/app/same.xyz"),
      node("b", "file", "same.xyz", "bundle/lib/deep/same.xyz"),
      node("c", "file", "other.xyz", "bundle/app/other.xyz"),
      node("fn", "function", "run", "bundle/app/same.xyz"),
    ];
    const first = { ...edge("imports", "a", "b", "imports"), evidenceIds: ["source-a"] };
    const second = { ...edge("calls", "fn", "b"), evidenceIds: ["source-fn"] };
    const map: ArchitectureGraph = {
      nodes, edges: [first, second],
      groups: [{ id: "group:bundle", name: "bundle", memberIds: nodes.map(({ id }) => id) }],
      emptyDirectories: ["bundle/app/empty/leaf", "unused/empty"],
    };
    const [bundle, unused] = listExplorerGroups(map);
    expect(bundle.items).toEqual([]);
    expect(bundle.children.map(({ path }) => path)).toEqual(["bundle/app", "bundle/lib"]);
    const [app, lib] = bundle.children;
    expect(app.items.map(({ id }) => id)).toEqual(["c", "a"]);
    expect(app.children[0].children[0]).toMatchObject({ name: "leaf", children: [], items: [] });
    expect(unused.children[0].path).toBe("unused/empty");
    expect(projectMapScope(map, { level: "overview" }).items.map(({ id }) => id)).toContain(unused.id);
    const view = projectMapScope(map, { level: "group", groupId: bundle.id });
    expect(view.items.map(({ id }) => id)).toEqual([app.id, lib.id]);
    expect(view.links).toEqual([{ id: JSON.stringify([app.id, lib.id]), source: app.id, target: lib.id, relations: [first, second] }]);
    expect(searchMapNodes(map, "bundle/lib/deep/same.xyz")[0]).toMatchObject({ fileId: "b", groupId: lib.children[0].id });
    expect(explorerAncestors(map, lib.children[0].id).map(({ id }) => id)).toEqual([bundle.id, lib.id, lib.children[0].id]);
    expect(findExplorerGroup(map, app.id)).toBe(app);
    expect(findStaticPath(map, "c", "a")).toBeNull();
    expect(findStaticPath(map, app.id, "c")).toBeNull();
    expect(findStaticPath(map, app.id, lib.id)?.edgeIds).toEqual(["imports"]);
    const { emptyDirectories, ...old } = map;
    expect(listExplorerGroups(old)[0].children[1].children[0].items[0].id).toBe("b");
    expect(summarizeGraph({ ...old, edges: [] }).entryFiles).toEqual([]);
  });

  it("navigates a deep snapshot at the ZIP entry limit, including a one-letter filename", () => {
    const directory = Array.from({ length: 80 }, () => "part").join("/");
    const nodes = Array.from({ length: 2_000 }, (_, i) =>
      node(String(i), "file", "x", directory + "/dir" + i + "/x"));
    const map: ArchitectureGraph = {
      nodes, edges: [], groups: [{ id: "group:part", name: "part", memberIds: nodes.map(({ id }) => id) }],
    };
    const last = nodes.at(-1)!;
    const hit = searchMapNodes(map, last.path)[0];
    expect(hit.fileId).toBe(last.id);
    expect(explorerAncestors(map, hit.groupId)).toHaveLength(81);
    const parent = findExplorerGroup(map, hit.groupId)!.parentId!;
    expect(projectMapScope(map, { level: "group", groupId: parent }).totalCount).toBe(2_000);
    expect(projectMapScope(map, { level: "group", groupId: hit.groupId }).items[0].id).toBe(last.id);
    expect(searchMapNodes(map, "x")).toHaveLength(12);
  });

  const sampleMap: ArchitectureGraph = {
    groups: [
      { id: "g-root", name: "Корень", memberIds: ["f-app", "fn-main", "f-db", "fn-query", "st-sql"] },
      { id: "g-web", name: "web", memberIds: ["f-web", "fn-handler", "cls-view"] },
    ],
    nodes: [
      node("f-app", "file", "app.py", "app.py"),
      node("fn-main", "function", "main", "app.py"),
      node("f-db", "file", "db.py", "db.py"),
      node("fn-query", "function", "query", "db.py"),
      node("st-sql", "storage", "SQLite", "db.py"),
      node("f-web", "file", "web/index.ts", "web/index.ts"),
      node("fn-handler", "function", "handle", "web/index.ts"),
      node("cls-view", "class", "View", "web/index.ts"),
    ],
    edges: [
      edge("e-main-query", "fn-main", "fn-query"),
      edge("e-query-sql", "fn-query", "st-sql"),
      edge("e-handler-main", "fn-handler", "fn-main"),
      edge("e-web-self", "fn-handler", "cls-view"),
    ],
  };

  it("projects overview with group counts, cross-group links and trace highlights", () => {
    const projected = projectMapScope(sampleMap, { level: "overview" }, {
      trace: { nodeIds: ["fn-main", "fn-query"], edgeIds: ["e-main-query"] },
    });
    expect(projected.items).toEqual([
      expect.objectContaining({ id: "g-root", name: "Корень", kind: "group", meta: "2 ф · 2 с · 3 св" }),
      expect.objectContaining({ id: "g-web", name: "web", kind: "group", meta: "1 ф · 2 с · 2 св" }),
    ]);
    expect(projected.links).toHaveLength(1);
    expect(projected.links[0]).toMatchObject({ source: "g-web", target: "g-root" });
    expect([...projected.highlightedIds]).toEqual(["g-root"]);
    expect([...projected.traceEdgeIds]).toEqual(["e-main-query"]);

    const filteredOverview = projectMapScope(sampleMap, { level: "overview" }, { filter: "handle" });
    expect(filteredOverview.items.map(({ id }) => id)).toEqual(["g-web"]);
  });

  it("rolls symbols up to files at group level while keeping storage and orphan symbols", () => {
    const withOrphan: ArchitectureGraph = {
      ...sampleMap,
      groups: [
        ...sampleMap.groups,
        { id: "g-virtual", name: "Виртуальные файлы", memberIds: ["fn-only", "cls-only"] },
      ],
      nodes: [
        ...sampleMap.nodes,
        node("fn-only", "function", "orphanFn", "virtual.py"),
        node("cls-only", "class", "OrphanCls", "virtual.py"),
      ],
      edges: [...sampleMap.edges, edge("e-orphan", "fn-only", "cls-only")],
    };

    const groupView = projectMapScope(withOrphan, { level: "group", groupId: "g-root" }, {
      trace: { nodeIds: ["fn-main", "fn-query"], edgeIds: ["e-main-query"] },
    });
    expect(groupView.items.map(({ id }) => id)).toEqual(["f-app", "f-db", "st-sql"]);
    expect(groupView.items.find(({ id }) => id === "f-app")?.meta).toBe("1 симв.");
    expect(groupView.links.map(({ source, target }) => [source, target])).toEqual([
      ["f-app", "f-db"],
      ["f-db", "st-sql"],
    ]);
    expect([...groupView.highlightedIds].sort()).toEqual(["f-app", "f-db"]);

    const orphanView = projectMapScope(withOrphan, { level: "group", groupId: "g-virtual" });
    expect(orphanView.items.map(({ id }) => id)).toEqual(["cls-only", "fn-only"]);
    expect(orphanView.links).toHaveLength(1);

    const byChildSymbol = projectMapScope(sampleMap, { level: "group", groupId: "g-root" }, { filter: "query" });
    expect(byChildSymbol.items.map(({ id }) => id)).toEqual(["f-db"]);
  });

  it("prioritizes connected and traced files when a group exceeds the node limit", () => {
    const bulkNodes: GraphNode[] = [];
    const memberIds: string[] = [];
    for (let i = 0; i < 60; i++) {
      const id = `f-${String(i).padStart(2, "0")}`;
      memberIds.push(id);
      bulkNodes.push(node(id, "file", `${id}.py`, `${id}.py`));
    }
    const largeMap: ArchitectureGraph = {
      groups: [{ id: "g-big", name: "Большая", memberIds }],
      nodes: bulkNodes,
      edges: [edge("e-last", "f-58", "f-59")],
    };
    const projected = projectMapScope(
      largeMap,
      { level: "group", groupId: "g-big" },
      { limit: 10, trace: { nodeIds: ["f-55"], edgeIds: [] } },
    );
    expect(projected.truncated).toBe(true);
    expect(projected.totalCount).toBe(60);
    expect(projected.items).toHaveLength(10);
    const visibleIds = projected.items.map(({ id }) => id);
    expect(visibleIds).toContain("f-55");
    expect(visibleIds).toContain("f-58");
    expect(visibleIds).toContain("f-59");
  });

  it("projects file focus with internal symbols, external neighbors and filter safety", () => {
    const fileView = projectMapScope(sampleMap, { level: "file", groupId: "g-root", fileId: "f-app" });
    expect(fileView.items.find(({ id }) => id === "f-app")?.meta).toBe("выбранный файл");
    expect(fileView.items.find(({ id }) => id === "fn-main")).toBeDefined();
    expect(fileView.items.find(({ id }) => id === "fn-query")).toMatchObject({
      external: true,
      meta: "db.py",
    });
    expect(fileView.items.find(({ id }) => id === "fn-handler")).toMatchObject({
      external: true,
      meta: "web/index.ts",
    });
    expect(fileView.links.map(({ id }) => id).sort()).toEqual(["e-handler-main", "e-main-query"]);

    const filtered = projectMapScope(
      sampleMap,
      { level: "file", groupId: "g-root", fileId: "f-app" },
      { filter: "query" },
    );
    expect(filtered.items.map(({ id }) => id)).toEqual(["f-app", "fn-query"]);
    expect([...fileView.highlightedIds]).toEqual([]);

    const tracedFile = projectMapScope(
      sampleMap,
      { level: "file", groupId: "g-root", fileId: "f-app" },
      { trace: { nodeIds: ["fn-main", "fn-query"], edgeIds: ["e-main-query"] } },
    );
    expect([...tracedFile.highlightedIds].sort()).toEqual(["fn-main", "fn-query"]);
  });

  it("searches across all nodes and maps matches to group and parent file", () => {
    expect(searchMapNodes(sampleMap, "a")).toEqual([]);
    const hits = searchMapNodes(sampleMap, "handle");
    expect(hits[0]).toMatchObject({
      node: expect.objectContaining({ id: "fn-handler" }),
      groupId: "g-web",
      fileId: "f-web",
    });
    expect(findGroupForNode(sampleMap, "fn-query")).toBe("g-root");
    expect(findFileForNode(sampleMap, "fn-query")).toBe("f-db");
  });

  it("summarizes languages, top connected files and explorer groups", () => {
    const summary = summarizeGraph(sampleMap, ["app.py", "db.py", "web/index.ts", "README.md"]);
    expect(summary.languages).toEqual(["Python", "TypeScript"]);
    const header = { id: "api", kind: "file" as const, path: "api.h", name: "api.h", evidenceIds: [] };
    const headerMap = { nodes: [header], edges: [], groups: [] };
    expect(summarizeGraph(headerMap, [{ path: "api.h", language: "C++" }]).languages).toEqual(["C++"]);
    expect(summarizeGraph(headerMap, ["api.h"]).languages).toEqual(["C"]);
    expect(summary.filesCount).toBe(4);
    expect(summary.symbolsCount).toBe(4);
    expect(summary.edgesCount).toBe(4);
    expect(summary.entryFiles[0]).toMatchObject({
      id: "f-app",
      linksCount: 2,
      groupId: "g-root",
    });

    const explorer = listExplorerGroups(sampleMap);
    expect(explorer.map(({ name }) => name)).toEqual(["Корень", "web"]);
    expect(explorer[0].items.map(({ id }) => id)).toEqual(["f-app", "f-db", "st-sql"]);
    expect(explorer[0].items.map(({ meta }) => meta)).toEqual(["1", "1", "БД"]);
    expect(explorer[1].items.map(({ id }) => id)).toEqual(["f-web"]);
  });

  it("hides isolated nodes cleanly when onlyConnected is enabled on large groups and files", () => {
    const fileNodes = Array.from({ length: 14 }, (_, i) => node(`f-${i}`, "file", `mod_${i}.py`, `mod_${i}.py`));
    const fnNodes = Array.from({ length: 12 }, (_, i) =>
      node(`fn-0-${i}`, "function", `helper_${i}`, "mod_0.py"),
    );
    const bigMap: ArchitectureGraph = {
      groups: [
        {
          id: "g-big",
          name: "Big",
          memberIds: [...fileNodes.map(({ id }) => id), ...fnNodes.map(({ id }) => id)],
        },
      ],
      nodes: [...fileNodes, ...fnNodes],
      edges: [edge("e-0-1", "f-0", "f-1", "imports"), edge("e-fn-0-1", "fn-0-0", "fn-0-1", "calls")],
    };

    const groupScope = projectMapScope(
      bigMap,
      { level: "group", groupId: "g-big" },
      { onlyConnected: true, keepNodeId: "f-5" },
    );
    expect(groupScope.items.map(({ id }) => id)).toEqual(["f-5", "f-0", "f-1"]);
    expect(groupScope.hiddenIsolatedCount).toBe(11);

    const fileScope = projectMapScope(
      bigMap,
      { level: "file", groupId: "g-big", fileId: "f-0" },
      { onlyConnected: true, keepNodeId: "fn-0-9" },
    );
    expect(fileScope.items.map(({ id }) => id)).toEqual(["f-0", "fn-0-9", "fn-0-0", "fn-0-1", "f-1"]);
    expect(fileScope.hiddenIsolatedCount).toBe(9);

    const allFileScope = projectMapScope(bigMap, { level: "file", groupId: "g-big", fileId: "f-0" });
    expect(allFileScope.items).toHaveLength(14);
    expect(allFileScope.hiddenIsolatedCount).toBe(0);
  });

  it("places isolated nodes in a separate grid below connected nodes without overlap", () => {
    const items = [
      { id: "a", name: "app", kind: "group" as const, meta: "2 ф", external: false, evidenceIds: [] },
      { id: "b", name: "core", kind: "group" as const, meta: "3 ф", external: false, evidenceIds: [] },
      { id: "c", name: "db", kind: "group" as const, meta: "1 ф", external: false, evidenceIds: [] },
      ...Array.from({ length: 8 }, (_, index) => ({
        id: `iso-${index}`,
        name: `file-${index}.txt`,
        kind: "file" as const,
        meta: "файл",
        external: false,
        evidenceIds: [],
      })),
    ];
    const links = [
      { id: "a->b", source: "a", target: "b", relations: [edge("e1", "a", "b", "imports")] },
      { id: "a->c", source: "a", target: "c", relations: [edge("e2", "a", "c", "imports")] },
      { id: "b->c", source: "b", target: "c", relations: [edge("e3", "b", "c", "imports")] },
    ];
    const nodeHeight = Number.parseFloat(tokens.layout["map-node-height"]);
    const standardWidth = Number.parseFloat(tokens.layout["map-node-width"]);
    const compactWidth = Number.parseFloat(tokens.layout["map-node-compact-width"]);
    for (const compact of [false, true]) {
      const nodeWidth = compact ? compactWidth : standardWidth;
      const { nodes } = layoutArchitecture(items, links, [], new Set(), null, compact);
      const byId = new Map(nodes.map((item) => [item.id, item]));
      const connectedBottom = Math.max(...["a", "b", "c"].map((id) => byId.get(id)!.position.y + nodeHeight));
      for (let index = 0; index < 8; index++) {
        const iso = byId.get(`iso-${index}`)!;
        expect(iso.position.y).toBeGreaterThan(connectedBottom);
      }
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i].position;
          const b = nodes[j].position;
          const overlaps = a.x < b.x + nodeWidth && a.x + nodeWidth > b.x
            && a.y < b.y + nodeHeight && a.y + nodeHeight > b.y;
          expect(overlaps, `nodes ${nodes[i].id} and ${nodes[j].id} overlap (compact=${compact})`).toBe(false);
        }
      }
    }
    const isolatedOnly = layoutArchitecture(items.slice(3), [], [], new Set(), null, false);
    expect(isolatedOnly.nodes).toHaveLength(8);
    for (let i = 0; i < isolatedOnly.nodes.length; i++) {
      for (let j = i + 1; j < isolatedOnly.nodes.length; j++) {
        const a = isolatedOnly.nodes[i].position;
        const b = isolatedOnly.nodes[j].position;
        const overlaps = a.x < b.x + standardWidth && a.x + standardWidth > b.x
          && a.y < b.y + nodeHeight && a.y + nodeHeight > b.y;
        expect(overlaps, `isolated-only nodes ${i} and ${j} overlap`).toBe(false);
      }
    }
  });
});
