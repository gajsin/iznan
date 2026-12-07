import { describe, expect, it } from "vitest";
import { findExplorerGroup, findGroupForNode, findStaticPath, projectMapScope, summarizeGraph } from "../src/domain/graph.js";
import { importTestProject } from "./fixtures/import-project.js";
import { exampleEntries } from "./fixtures/zip.js";

describe("импорт ZIP", () => {
  it("сохраняет снимок, диапазоны исходников и причины пропусков", async () => {
    const entries = [...exampleEntries, { name: "notes.unknown", text: "included" }];
    const { project, evidence } = await importTestProject(entries);
    const { map } = project;
    expect(map.coverage).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "notes.unknown", status: "unsupported" }),
      expect.objectContaining({ path: "lib/other.rb", status: "analyzed" }),
    ]));
    expect(map.edges).toContainEqual(expect.objectContaining({ source: "file:web/index.html", target: "file:web/main.js" }));
    const ruby = map.nodes.find(({ path }) => path === "lib/other.rb")!;
    expect(evidence(ruby.evidenceIds[0])?.lines).toEqual(["puts 'readable source'", "puts 'second line'", ""]);
    const { project: duplicate } = await importTestProject(entries);
    expect(duplicate.id).not.toBe(project.id);
    expect(duplicate.snapshotId).not.toBe(project.snapshotId);
  });

  it("сохраняет только пустые листовые каталоги и различает полные пути неизвестного стека", async () => {
    const folder = (name: string) => ({ name, mode: 0o040755 });
    const { project: { map }, evidence } = await importTestProject([
      folder("bundle/empty/"), folder("bundle/empty/deep/"),
      { name: "bundle/a/item.xyz", text: "first" }, folder("bundle/a/"),
      { name: "bundle/a/deeper/item.xyz", text: "second" },
      { name: "bundle/raw.xyz", bytes: Buffer.from([0xff]) }, folder("bundle/"),
    ]);
    expect(map.emptyDirectories).toEqual(["bundle/empty/deep"]);
    expect(map.edges).toEqual([]);
    for (const [path, value] of [["bundle/a/item.xyz", "first"], ["bundle/a/deeper/item.xyz", "second"]]) {
      const file = map.nodes.find((node) => node.path === path)!;
      expect(evidence(file.evidenceIds[0])?.lines).toEqual([value]);
    }
    expect(map.coverage).toContainEqual({ path: "bundle/raw.xyz", status: "skipped", reason: "Файл не является читаемым UTF-8" });
    expect(map.nodes.find(({ path }) => path === "bundle/raw.xyz")?.evidenceIds).toEqual([]);
  });

  it("открывает каталог модуля и его исходное основание в смешанном проекте", async () => {
    const { project: { map }, evidence } = await importTestProject([
      ...exampleEntries, { name: "lib/manual.unknown", text: "local notes" },
      { name: "infra/main.tf", text: 'module "net" {\n  source = "./modules/net/"\n}\n' },
      { name: "infra/modules/net/main.tf", text: "" },
    ]);
    const source = "file:infra/main.tf";
    const folder = "directory:infra/modules/net";
    const group = findExplorerGroup(map, findGroupForNode(map, folder));
    expect(group?.items.map((node) => node.path)).toEqual(["infra/modules/net/main.tf"]);
    const edge = map.edges.find((item) => item.source === source && item.target === folder)!;
    expect(edge.kind).toBe("loads");
    expect(edge.evidenceIds.map((id) => evidence(id)?.lines)).toEqual([['  source = "./modules/net/"']]);
    expect(findStaticPath(map, source, folder)?.edgeIds).toEqual([edge.id]);
    expect(projectMapScope(map, { level: "file", groupId: "group:infra", fileId: source }).items)
      .toContainEqual(expect.objectContaining({ id: folder, kind: "directory", external: true }));
    expect(projectMapScope(map, { level: "group", groupId: "group:infra" }).links)
      .toContainEqual(expect.objectContaining({ source, target: "group:infra/modules", relations: [edge] }));
    expect(findStaticPath(map, folder, "file:infra/modules/net/main.tf")).toBeNull();
    expect(summarizeGraph(map).languages).toEqual(expect.arrayContaining(["JavaScript", "HTML", "Ruby", "Terraform / HCL"]));
    const unknown = map.nodes.find((node) => node.path === "lib/manual.unknown")!;
    expect(evidence(unknown.evidenceIds[0])?.lines).toEqual(["local notes"]);
    expect(map.edges).toContainEqual(expect.objectContaining({ kind: "imports", source: "file:web/main.js", target: "file:lib/run.js" }));
    expect(map.edges.some(({ kind }) => kind === "calls")).toBe(false);
  });
});
