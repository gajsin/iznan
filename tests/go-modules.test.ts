import { expect, it } from "vitest";
import { importTestProject } from "./fixtures/import-project.js";

it.each(["", "outer/checkout/"])("открывает Go-пакет, внешние импорты и объявления в ZIP %s", async (prefix) => {
  const command = prefix + "cmd/app/main.go";
  const domain = prefix + "engine.go";
  const { project: { map }, evidence } = await importTestProject([
    { name: prefix + "go.mod", text: "module example.test/engine\n\ngo 1.24\n" },
    { name: domain, text: "package engine\n\nfunc Exec() { helper() }" },
    { name: prefix + "helper.go", text: "package engine\n\nfunc helper() {}" },
    { name: prefix + "engine_test.go", text: "package engine_test\n\nfunc Exec() {}" },
    { name: command, text: [
      "package main",
      'import local "example.test/engine"',
      'import "fmt"',
      "func outside() { local.Exec() }",
      "func shadow(local *Adapter) { local.Exec() }",
      "type Adapter struct{}",
      "func (a *Adapter) Exec() {}",
    ].join("\n") },
  ]);
  const entry = map.edges.find(edge => edge.kind === "imports" && edge.source === "file:" + command);
  expect(entry?.target).toBe("directory:" + prefix.replace(/\/$/u, ""));
  expect(entry?.evidenceIds.map(id => evidence(id))).toEqual([
    expect.objectContaining({ path: command, startLine: 2, endLine: 2, lines: ['import local "example.test/engine"'] }),
    expect.objectContaining({ path: prefix + "go.mod", startLine: 1, endLine: 1, lines: ["module example.test/engine"] }),
  ]);
  const declared = map.nodes.find(node => node.path === domain && node.name === "Exec");
  expect(declared?.kind).toBe("function");
  expect(evidence(declared!.evidenceIds[0])).toMatchObject({ path: domain, startLine: 3, endLine: 3 });
  expect(map.nodes.find(node => node.path === command && node.name === "Adapter")?.kind).toBe("class");
  const external = map.externals?.find(reference => reference.reference === "fmt");
  expect(evidence(external!.evidenceIds[0])).toMatchObject({ path: command, startLine: 3, endLine: 3 });
  expect(map.edges).toHaveLength(1);
  expect(map.gaps).toEqual([]);
});

it("объясняет вложенный Go-модуль, replace и неизвестный профиль без ложного разрешения", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "go.mod", text: "module example.test/engine\nreplace example.test/engine/redirect => example.test/external v1.2.3" },
    { name: "nested/go.mod", text: "module example.test/engine/nested" },
    { name: "nested/module.go", text: "package nested\nfunc Exec() {}" },
    { name: "redirect/module.go", text: "package redirect\nfunc Exec() {}" },
    { name: "tagged/module.go", text: "//go:build custom\n\npackage tagged\nfunc Exec() {}" },
    { name: "platform/module_linux.go", text: "package platform\nfunc Exec() {}" },
    { name: "cmd/main.go", text: [
      "package main",
      'import n "example.test/engine/nested"',
      'import r "example.test/engine/redirect"',
      'import t "example.test/engine/tagged"',
      'import p "example.test/engine/platform"',
      "func main() { n.Exec(); r.Exec(); t.Exec(); p.Exec() }",
    ].join("\n") },
  ]);
  expect(map.edges).toEqual([]);
  expect(map.gaps.filter(gap => gap.kind === "imports" && gap.source === "file:cmd/main.go").map(gap => [
    evidence(gap.evidenceIds[0])?.startLine, gap.reason,
  ])).toEqual([
    [2, "Импорт относится к отдельно объявленному модулю Go"],
    [3, "Привязка импорта зависит от replace в go.mod"],
    [4, "Состав пакета Go зависит от неподтверждённого профиля сборки"],
    [5, "Состав пакета Go зависит от неподтверждённого профиля сборки"],
  ]);
});

it("разрешает импорт из внешнего Go-теста в том же каталоге и оставляет самоимпорт пробелом", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "go.mod", text: "module example.test/engine" },
    { name: "engine.go", text: "package engine\nfunc Exec() {}" },
    { name: "external_test.go", text: 'package engine_test\nimport "example.test/engine"\nfunc test() { engine.Exec() }' },
    { name: "internal_test.go", text: 'package engine\nimport "example.test/engine"\nfunc self() { engine.Exec() }' },
  ]);
  expect(map.edges.filter(edge => edge.kind === "imports").map(edge => [edge.source, edge.target])).toEqual([
    ["file:external_test.go", "directory:"],
  ]);
  expect(evidence(map.edges[0].evidenceIds[0])).toMatchObject({ path: "external_test.go", startLine: 2, endLine: 2 });
  expect(map.gaps.filter(gap => gap.kind === "imports")).toEqual([expect.objectContaining({
    source: "file:internal_test.go", reason: "Пакет Go не может импортировать себя",
  })]);
});

it("различает рабочее пространство, локальный replace и внешний Go-модуль", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "go.mod", text: "module example.test/engine\nreplace example.test/side => ./side\n" },
    { name: "go.work", text: "go 1.24\nuse .\n" },
    { name: "main.go", text: 'package main\nimport "example.test/engine/lib"\nimport "example.test/side"\nimport "example.test/outside"\n' },
    { name: "lib/lib.go", text: "package lib\ntype T struct {}\n" },
    { name: "side/side.go", text: "package side\n" },
  ]);
  expect(map.edges).toEqual([]);
  expect(map.gaps.map(gap => [evidence(gap.evidenceIds[0])?.startLine, gap.reason])).toEqual([
    [2, "Конфигурация рабочего пространства Go не установлена"],
    [3, "Привязка импорта зависит от replace в go.mod"],
  ]);
  expect(map.externals?.map(item => [evidence(item.evidenceIds[0])?.startLine, item.reference])).toEqual([[4, "example.test/outside"]]);
});
