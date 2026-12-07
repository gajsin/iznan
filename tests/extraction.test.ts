import { describe, expect, it } from "vitest";
import { findStaticPath, graphLinks } from "../src/domain/graph.js";
import { staticMapSchema } from "../src/domain/map-schema.js";
import type { StaticMap } from "../src/domain/map-schema.js";
import { parserFor } from "../src/server/map/grammar.node.js";
import { buildStaticMap } from "../src/server/map/static-map.js";
import { layoutArchitecture } from "../src/ui/architecture-map.js";

describe("static maps", () => {
  it("opens source without README and distinguishes coverage states", async () => {
    const source = [
      { path: "web/index.html", text: '<script src="./main.js"></script><script>dynamic()</script>' },
      { path: "web/based.html", text: '<base href="./"><script src="main.js"></script>' },
      { path: "web/main.js", text: "function turn() {}\nexport function run() { turn(); turn(); }\n" },
      { path: "src/ui.tsx", text: "export function View() { return <span />; }" },
      { path: "src/view.jsx", text: "export function View() { return <span />; }" },
      { path: "empty.py", text: "" },
      { path: "invalid.py", text: "def unclosed(" },
      { path: "schema.sql", text: "CREATE TABLE records (id INTEGER);" },
      { path: "src/lib.rs", text: "pub fn show() {}" },
      { path: "src/notes.unknown", text: "original text" },
      { path: "remote.html", text: '<base href="https://example.invalid/"><script src="web/main.js"></script>' },
      { path: "data.html", text: '<script type="application/json" src="web/main.js"></script>' },
      { path: "blob", text: null, skipReason: "Двоичный файл" },
    ];
    const map = staticMapSchema.parse(await buildStaticMap(source, [], parserFor));
    expect(await buildStaticMap([...source].reverse(), [], parserFor)).toEqual(map);
    expect(Object.fromEntries(map.coverage.map(({ path, status }) => [path, status]))).toMatchObject({
      "empty.py": "analyzed", "invalid.py": "syntax-error", "schema.sql": "analyzed", blob: "skipped",
      "web/index.html": "analyzed", "src/ui.tsx": "analyzed", "src/view.jsx": "analyzed", "src/lib.rs": "analyzed",
      "src/notes.unknown": "unsupported",
    });
    const otherLanguage = map.nodes.find((entry) => entry.id === "file:src/notes.unknown");
    expect(map.evidence.find(({ id }) => id === otherLanguage?.evidenceIds[0])).toMatchObject({ path: "src/notes.unknown", startLine: 1 });
    const loads = map.edges.filter(({ kind }) => kind === "loads");
    expect(loads).toHaveLength(2);
    expect(loads).toContainEqual(expect.objectContaining({ source: "file:web/based.html", target: "file:web/main.js" }));
    const main = loads.find(({ source }) => source === "file:web/index.html");
    expect(main).toMatchObject({ target: "file:web/main.js" });
    expect(map.evidence.find(({ id }) => id === main?.evidenceIds[0])).toMatchObject({
      path: "web/index.html", startLine: 1, endLine: 1,
    });
    expect(map.externals).toContainEqual(expect.objectContaining({ source: "file:remote.html", kind: "loads" }));
    expect(map.edges.filter(({ kind }) => kind === "calls")).toEqual([]);
    expect(map.gaps.filter(({ kind }) => kind === "calls")).toEqual([]);
    for (const name of ["run", "turn"]) expect(map.nodes.some(node => node.kind === "function" && node.name === name)).toBe(true);
  });

  it("does not invent a path through two unrelated members of the same group", () => {
    const map: Pick<StaticMap, "nodes" | "edges" | "groups"> = {
      nodes: ["a", "b1", "b2", "c"].map((id) => ({ id, kind: "function", name: id, path: id, evidenceIds: [] })),
      groups: [{ id: "B", name: "B", memberIds: ["b1", "b2"] }],
      edges: [connection("a-b1", "a", "b1"), connection("b2-c", "b2", "c")],
    };
    expect(findStaticPath(map, "a", "B")).toEqual({ nodeIds: ["a", "b1"], edgeIds: ["a-b1"] });
    expect(findStaticPath(map, "a", "c")).toBeNull();
    map.edges.push(connection("b1-b2", "b1", "b2"), connection("parallel", "b1", "b2"));
    expect(findStaticPath(map, "a", "c")).toEqual({
      nodeIds: ["a", "b1", "b2", "c"], edgeIds: ["a-b1", "b1-b2", "b2-c"],
    });
    map.edges.push(connection("c-a", "c", "a"));
    expect(findStaticPath(map, "c", "a")?.edgeIds).toEqual(["c-a"]);
  });

  it("preserves parallel operations and their directions across grouping and detail", () => {
    const nodes = ["a", "b"].map((id) => ({ id, kind: "file" as const, name: id, path: id, evidenceIds: [] }));
    const edges = [connection("writes", "a", "b", "writes"), connection("reads", "a", "b", "reads"),
      connection("returns", "b", "a")];
    const map = { nodes, edges, groups: [
      { id: "first", name: "Первая", memberIds: ["a"] }, { id: "second", name: "Вторая", memberIds: ["b"] },
    ] };
    const overview = graphLinks(map, false, new Set(map.groups.map(({ id }) => id)));
    expect(overview).toEqual([
      expect.objectContaining({ source: "first", target: "second", relations: [edges[0], edges[1]] }),
      expect.objectContaining({ source: "second", target: "first", relations: [edges[2]] }),
    ]);
    const detail = graphLinks(map, true, new Set(["a", "b"]));
    expect(detail.map(({ id }) => id)).toEqual(["writes", "reads", "returns"]);
    expect(detail[0].relations[0]).toBe(edges[0]);
  });

  it("distinguishes identical parallel labels using the saved source lines", async () => {
    const items = ["a", "b"].map((id) => ({ id, name: id, evidenceIds: [] }));
    const label = "Вызывает функцию с длинным именем, которое сокращается на карте";
    const edges = ["second", "first"].map((id) => ({
      ...connection(id, "a", "b"), label, evidenceIds: ["missing", id],
    }));
    const links = edges.map(({ id, source, target }, index) => ({ id, source, target, relations: [edges[index]] }));
    const evidence = new Map([
      ["first", { id: "first", path: "core/review_config.py", startLine: 6, endLine: 6, source: "code" as const }],
      ["second", { id: "second", path: "core/review_config.py", startLine: 8, endLine: 9, source: "code" as const }],
    ]);
    for (const compact of [false, true]) {
      const { edges: routed } = layoutArchitecture(items, links, [], new Set(), null, compact, evidence);
      expect(routed.map(({ id, source, target }) => [id, source, target])).toEqual([["second", "a", "b"], ["first", "a", "b"]]);
      expect(routed[0].label).toMatch(/ · 8–9$/);
      expect(routed[1].label).toMatch(/ · 6$/);
      expect(routed[0].ariaLabel).toContain(label + " · core/review_config.py:8–9");
      expect(routed[1].ariaLabel).toContain(label + " · core/review_config.py:6");
    }
    const { edges: fallback } = layoutArchitecture(items, links, [], new Set());
    expect(fallback[0].label).toMatch(/ · №2$/);
    expect(fallback[1].label).toMatch(/ · №1$/);

    const prefix = "x".repeat(28);
    const imports = `import './${prefix}AA/../target.js'; import './${prefix}BB/../target.js';`;
    const map = await buildStaticMap([
      { path: "src/main.js", text: imports + "\n" + imports },
      { path: "src/target.js", text: "export const target = 1;\n" },
    ], [], parserFor);
    const visible = new Set(["file:src/main.js", "file:src/target.js"]);
    const longLinks = graphLinks(map, true, visible);
    const longItems = map.nodes.filter(({ id }) => visible.has(id));
    const longEvidence = new Map(map.evidence.map((entry) => [entry.id, entry]));
    const { edges: longEdges } = layoutArchitecture(longItems, longLinks, [], new Set(), null, false, longEvidence);
    expect(longEdges).toHaveLength(4);
    expect(new Set(longEdges.map(({ label }) => label)).size).toBe(4);
    expect(longEdges.map(({ id }) => id)).toEqual(longLinks.map(({ id }) => id));
    expect(longEdges.map(({ ariaLabel }) => ariaLabel)).toEqual([
      expect.stringContaining("src/main.js:1"), expect.stringContaining("src/main.js:1"),
      expect.stringContaining("src/main.js:2"), expect.stringContaining("src/main.js:2"),
    ]);
  });

  it("anchors recursive arrows to their node and highlights a traced group without an inter-group arrow", () => {
    const edge = connection("loop", "node", "node");
    const detail = layoutArchitecture([{ id: "node", name: "Узел", evidenceIds: [] }],
      [{ id: edge.id, source: edge.source, target: edge.target, relations: [edge] }], [], new Set());
    const bottom = detail.nodes[0].position.y + Number(detail.nodes[0].style?.height);
    const path = detail.edges[0].data!.path;
    expect(path).toMatch(new RegExp("^M[^,]+," + bottom + " C"));
    expect(path.endsWith("," + bottom)).toBe(true);
    expect(detail.edges[0].id).toBe("loop");
    const overview = layoutArchitecture([{ id: "group", name: "Группа", evidenceIds: [] }], [], [], new Set(["group"]));
    expect(overview.nodes[0].ariaLabel).toContain("На найденном пути");
    expect(overview.nodes[0].data.label).toMatchObject({ props: { "data-active": true } });
    expect(overview.nodes[0].style).not.toHaveProperty("borderWidth");
  });

  it("compacts verbose import prefixes on map pills and avoids node/label overlaps", () => {
    const items = [
      { id: "a", name: "pipeline.py", evidenceIds: [] },
      { id: "b", name: "image_processor.py", evidenceIds: [] },
      { id: "c", name: "formatter.py", evidenceIds: [] },
      { id: "d", name: "schema.sql", evidenceIds: [] },
      { id: "e", name: "export.ts", evidenceIds: [] },
      { id: "f", name: "extra.tf", evidenceIds: [] },
    ];
    const samples: Array<[string, string, string, StaticMap["edges"][number]["kind"], string, string]> = [
      ["e1", "a", "b", "imports", "Импортирует core.image_processor.ImageProcessor", "ImageProcessor"],
      ["e2", "a", "c", "imports", "Импортирует core.formatter.Formatter", "Formatter"],
      ["e3", "b", "d", "references", "Внешний ключ → snapshots", "FK → snapshots"],
      ["e4", "c", "e", "imports", "Импортирует ../../../../../src/domain/export-markdown.js", "export-markdown.js"],
      ["e5", "a", "e", "imports", "Импортирует типы ../../domain/map-schema.js", "типы map-schema.js"],
      ["e6", "b", "c", "imports", "Импортирует com.app.models.*", "models.*"],
      ["e7", "c", "d", "imports", "Импортирует Rust crate::models::*", "models::*"],
      ["e8", "d", "e", "loads", "Загружает скрипт app.min.js?v=1", "app.min.js"],
      ["e9", "b", "e", "imports", "Подключает заголовок utils.hxx", "utils.hxx"],
      ["e10", "e", "f", "writes", "Изменяет таблицу events", "пишет events"],
      ["e11", "d", "f", "reads", "Читает выход module.network.vpc_id", "network.vpc_id"],
      ["e12", "a", "f", "imports", "Импортирует global::MyApp.Core.Auth", "Auth"],
    ];
    const links = samples.map(([id, source, target, kind, label]) => ({
      id,
      source,
      target,
      relations: [{ ...connection(id, source, target, kind), label }],
    }));
    const { nodes, edges } = layoutArchitecture(items, links, [], new Set());
    expect(edges.map(({ label }) => label)).toEqual(samples.map((s) => s[5]));
    expect(edges[0].ariaLabel).toContain("Импортирует core.image_processor.ImageProcessor");

    for (const edge of edges) {
      const text = String(edge.label ?? "");
      const halfW = (text.length * 7.4 + 16) / 2;
      const halfH = 12;
      const ex1 = edge.data!.labelX - halfW;
      const ex2 = edge.data!.labelX + halfW;
      const ey1 = edge.data!.labelY - halfH;
      const ey2 = edge.data!.labelY + halfH;
      for (const node of nodes) {
        const nx1 = node.position.x;
        const ny1 = node.position.y;
        const nx2 = nx1 + Number(node.style?.width);
        const ny2 = ny1 + Number(node.style?.height);
        const overlaps = ex1 < nx2 && ex2 > nx1 && ey1 < ny2 && ey2 > ny1;
        expect(overlaps, `Edge "${text}" overlapped node ${node.id}`).toBe(false);
      }
    }
  });

});


function connection(id: string, source: string, target: string, kind: StaticMap["edges"][number]["kind"] = "calls"): StaticMap["edges"][number] {
  return { id, source, target, kind, label: id, origin: "static", evidenceIds: [] };
}
