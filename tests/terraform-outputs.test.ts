import { expect, it } from "vitest";
import { importTestProject } from "./fixtures/import-project.js";

it("открывает выход локального модуля Terraform через факты загрузки и объявления", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "bundle/app/main.tf", text: 'module "network" {\n  source = "../net"\n}\noutput "result" {\n  value = module.network.id\n}' },
    { name: "bundle/app/use.tf", text: 'output "other" {\n  value = module.network.id\n}' },
    { name: "bundle/net/outputs.tf", text: 'output "id" {\n  value = "local"\n}' },
    { name: "bundle/foreign/outputs.tf", text: 'output "id" {\n  value = "foreign"\n}' },
  ]);
  expect(map.edges).toContainEqual(expect.objectContaining({
    source: "file:bundle/app/main.tf", kind: "loads", target: "directory:bundle/net",
  }));
  const output = map.nodes.find(node => node.kind === "field" && node.name === "id" && node.path === "bundle/net/outputs.tf");
  expect(output).toBeDefined();
  const reads = map.edges.filter(({ kind }) => kind === "reads");
  expect(reads.map(({ source, target }) => [source, target])).toEqual([
    ["file:bundle/app/main.tf", output?.id], ["file:bundle/app/use.tf", output?.id],
  ]);
  expect(reads[0].evidenceIds.map(id => evidence(id))).toEqual([
    expect.objectContaining({ path: "bundle/app/main.tf", startLine: 5, endLine: 5, lines: ["  value = module.network.id"] }),
    expect.objectContaining({ path: "bundle/app/main.tf", startLine: 2, endLine: 2, lines: ['  source = "../net"'] }),
    expect.objectContaining({ path: "bundle/net/outputs.tf", startLine: 1, endLine: 3, lines: ['output "id" {', '  value = "local"', "}"] }),
  ]);
});

it("объясняет недоказуемые и затенённые чтения выходов Terraform", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "project/main.tf", text: [
      'module "external" { source = "public/example/aws" }',
      'module "duplicate" { source = "./net" }',
      'module "local" { source = "./net" }',
      'module "many" {',
      '  source = "./net"',
      '  count = 2',
      '}',
      'output "external" { value = module.external.id }',
      'output "duplicate" { value = module.duplicate.id }',
      'output "missing" { value = module.local.missing }',
      'output "ambiguous" { value = module.local.conflict }',
      'output "indexed" { value = module.many[count.index].id }',
      'output "shadowed" { value = [for module in var.items : module.local.id] }',
    ].join("\n") },
    { name: "project/duplicate.tf", text: 'module "duplicate" { source = "./net" }' },
    { name: "project/net/outputs.tf", text: 'output "id" { value = 1 }\noutput "conflict" { value = 2 }' },
    { name: "project/net/other.tf", text: 'output "conflict" { value = 3 }' },
  ]);
  expect(map.edges.filter(edge => edge.kind === "reads")).toEqual([]);
  expect(map.externals).toEqual([expect.objectContaining({ source: "file:project/main.tf", reference: "public/example/aws" })]);
  expect(map.edges.filter(edge => edge.kind === "loads").map(edge => evidence(edge.evidenceIds[0])?.startLine)).toEqual([3, 5]);
  expect(map.gaps.filter(gap => gap.kind === "loads").map(gap => [
    evidence(gap.evidenceIds[0])?.path, evidence(gap.evidenceIds[0])?.startLine,
  ])).toEqual([["project/duplicate.tf", 1], ["project/main.tf", 2]]);
  expect(map.gaps.filter(gap => gap.kind === "reads").map(gap => [
    evidence(gap.evidenceIds[0])?.startLine, gap.reason,
  ])).toEqual([
    [9, "Имя модуля Terraform не установлено однозначно"],
    [10, "Выход модуля Terraform отсутствует в снимке"],
    [11, "Однозначное объявление не установлено"],
    [12, "Индексированное обращение к модулю Terraform не разрешается"],
    [13, "Имя module переопределено переменной цикла Terraform"],
  ]);
});

it("разрешает источник итерации Terraform и отличает привязку внутри шаблона", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "main.tf", text: [
      'module "child" { source = "./child" }',
      "locals {",
      '  value = "%{ for module in module.child.values }${module.child.x}%{ endfor }"',
      "}",
    ].join("\n") },
    { name: "child/outputs.tf", text: 'output "x" { value = 1 }\noutput "values" { value = [{child={x="hello"}}] }' },
  ]);
  expect(map.edges.filter(edge => edge.kind === "reads").map(edge => edge.label)).toEqual([
    "Читает выход module.child.values",
  ]);
  const gap = map.gaps.find(item => item.kind === "reads" && item.reference === "Читает выход module.child.x");
  expect(gap?.reason).toBe("Имя module переопределено переменной цикла Terraform");
  expect(evidence(gap!.evidenceIds[0])).toMatchObject({ path: "main.tf", startLine: 3, endLine: 3 });
});
