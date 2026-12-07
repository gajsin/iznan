import { expect, it } from "vitest";
import { importTestProject } from "./fixtures/import-project.js";

it("связывает SQLite FOREIGN KEY с объявленной позднее таблицей из той же схемы", async () => {
  const path = "db/init.sql";
  const text = [
    "DROP TABLE IF EXISTS [Album];",
    "DROP TABLE IF EXISTS [Artist];",
    'CREATE TABLE "mAiN"."Album" (',
    "  id INTEGER PRIMARY KEY,",
    "  performer INTEGER,",
    "  FOREIGN KEY(performer) REFERENCES [ARTIST](id)",
    "    ON DELETE NO ACTION",
    ");",
    "CREATE TABLE `Artist` (id INTEGER PRIMARY KEY);",
    "SELECT * FROM main.[aLbUm];",
  ].join("\n");
  const result = await importTestProject([{ name: path, text }]);
  const { map } = result.project;
  const tables = map.nodes.filter(node => node.kind === "storage");
  expect(tables.map(node => node.name)).toEqual(["Album", "Artist"]);
  const foreignKeys = map.edges.filter(edge => edge.kind === "references");
  expect(foreignKeys).toEqual([expect.objectContaining({ source: tables[0].id, target: tables[1].id })]);
  expect(foreignKeys[0].evidenceIds.map(result.evidence)).toEqual([
    expect.objectContaining({ path, startLine: 6, endLine: 7, lines: ["  FOREIGN KEY(performer) REFERENCES [ARTIST](id)", "    ON DELETE NO ACTION"] }),
    expect.objectContaining({ path, startLine: 3, endLine: 8 }),
    expect.objectContaining({ path, startLine: 9, endLine: 9, lines: ["CREATE TABLE `Artist` (id INTEGER PRIMARY KEY);"] }),
  ]);
  expect(map.edges.filter(edge => edge.kind === "reads")).toEqual([
    expect.objectContaining({ source: "file:" + path, target: tables[0].id }),
  ]);
  expect(map.gaps).toEqual([]);
});

it("различает SQLite main и temp и показывает недоказанные адресаты внешних ключей", async () => {
  const result = await importTestProject([
    { name: "db/main.sql", text: [
      'CREATE TABLE "A""B" (id INTEGER PRIMARY KEY);',
      'CREATE TEMP TABLE "A""B" (id INTEGER);',
      'CREATE TABLE main.child (id INTEGER REFERENCES [a"B](id));',
      'CREATE TEMP TABLE tempChild (id INTEGER REFERENCES [a"B](id));',
      "CREATE TABLE missingChild (id INTEGER REFERENCES missing(id));",
      "CREATE TABLE duplicateChild (id INTEGER REFERENCES repeated(id));",
      "CREATE TABLE repeated (id INTEGER PRIMARY KEY);",
      "CREATE TABLE IF NOT EXISTS repeated (name TEXT);",
      'SELECT * FROM "A""B";',
      'SELECT * FROM main.[A"B];',
    ].join("\n") },
    { name: "db/unordered.sql", text: "CREATE TABLE missing (id INTEGER PRIMARY KEY);" },
  ]);
  const { map } = result.project;
  const nodes = map.nodes.filter(node => node.kind === "storage" && node.path === "db/main.sql");
  const table = nodes.find(node => node.name === 'A"B');
  const child = nodes.find(node => node.name === "child");
  expect(map.edges.filter(edge => edge.kind === "references")).toEqual([
    expect.objectContaining({ source: child?.id, target: table?.id }),
  ]);
  expect(map.edges.filter(edge => edge.kind === "reads")).toEqual([
    expect.objectContaining({ source: "file:db/main.sql", target: table?.id }),
  ]);
  expect(map.gaps.filter(gap => gap.kind === "references").map(gap => [
    result.evidence(gap.evidenceIds[0])?.startLine, gap.reason,
  ])).toEqual([
    [4, "Внешний ключ относится к схеме вне main SQLite"],
    [5, "Таблица внешнего ключа не установлена в том же SQL-файле"],
    [6, "Имя таблицы внешнего ключа SQLite неоднозначно"],
  ]);
  expect(map.gaps.filter(gap => gap.kind === "reads").map(gap => result.evidence(gap.evidenceIds[0])?.startLine)).toEqual([9]);
});

it("не переносит подтверждение внешнего ключа через неизвестное изменение схемы SQLite", async () => {
  const path = "db/changed.sql";
  const result = await importTestProject([{ name: path, text: [
    "CREATE TABLE child (id INTEGER REFERENCES target(id));",
    "ATTACH DATABASE 'elsewhere.db' AS extra;",
    "CREATE TABLE target (id INTEGER PRIMARY KEY);",
  ].join("\n") }]);
  const { map } = result.project;
  expect(map.edges).toEqual([]);
  expect(map.gaps.filter(gap => gap.kind === "references")).toEqual([
    expect.objectContaining({ reason: "Таблица внешнего ключа не установлена в том же SQL-файле" }),
  ]);
  expect(result.evidence(map.gaps[0].evidenceIds[0])).toMatchObject({ path, startLine: 1, endLine: 1 });
});

it("ограничивает сомнительный DROP именем таблицы и учитывает только ASCII-регистр SQLite", async () => {
  const path = "db/changed.sql";
  const result = await importTestProject([{ name: path, text: [
    "CREATE TABLE replaced (id INTEGER PRIMARY KEY);",
    "DROP TABLE IF EXISTS replaced;",
    "CREATE TABLE replaced (name TEXT);",
    'CREATE TABLE "Ä" (id INTEGER PRIMARY KEY);',
    'CREATE TABLE child (a INTEGER REFERENCES replaced(name), b INTEGER REFERENCES "ä"(id));',
    'SELECT * FROM main."Ä";',
    "SELECT * FROM main.replaced;",
  ].join("\n") }]);
  const { map } = result.project;
  expect(map.edges.filter(edge => edge.kind === "references")).toEqual([]);
  expect(map.edges.filter(edge => edge.kind === "reads").map(edge => edge.target)).toEqual([
    map.nodes.find(node => node.kind === "storage" && node.name === "Ä")?.id,
  ]);
  expect(map.gaps.filter(gap => gap.kind === "references").map(gap => gap.reason)).toEqual([
    "Имя таблицы внешнего ключа SQLite неоднозначно",
    "Таблица внешнего ключа не установлена в том же SQL-файле",
  ]);
  expect(map.gaps.filter(gap => gap.kind === "reads").map(gap => result.evidence(gap.evidenceIds[0])?.startLine)).toEqual([7]);
});

it("после снятия временного затенения связывает чтение с main и сохраняет строки DROP", async () => {
  const path = "db/drop-temp.sql";
  const { project: { map }, evidence } = await importTestProject([{ name: path, text: [
    "CREATE TABLE main.t (id INTEGER PRIMARY KEY);",
    "CREATE TEMP TABLE t (id INTEGER PRIMARY KEY);",
    "SELECT * FROM t;",
    "DROP TABLE temp.t;",
    "SELECT * FROM t;",
    "CREATE TEMP TABLE t (id INTEGER PRIMARY KEY);",
    "DROP TABLE t;",
    "SELECT * FROM t;",
  ].join("\n") }]);
  const target = map.nodes.find(node => node.kind === "storage" && node.name === "t");
  expect(map.edges.filter(edge => edge.kind === "reads").map(edge => [
    edge.source, edge.target, edge.evidenceIds.map(id => evidence(id)?.startLine),
  ])).toEqual([
    ["file:" + path, target?.id, [5, 4, 1]],
    ["file:" + path, target?.id, [8, 6, 7, 1]],
  ]);
  expect(map.gaps.filter(gap => gap.kind === "reads").map(gap => evidence(gap.evidenceIds[0])?.startLine)).toEqual([3]);
});

it("помечает условный внешний ключ и сохраняет прежнее прямое чтение SQLite", async () => {
  const path = "db/conditional.sql";
  const { project: { map }, evidence } = await importTestProject([{ name: path, text: [
    "CREATE TABLE parent (id INTEGER PRIMARY KEY);",
    "CREATE TABLE IF NOT EXISTS child (id INTEGER REFERENCES parent(id));",
    "CREATE TABLE other (id INTEGER REFERENCES child(id));",
    "SELECT * FROM child;",
  ].join("\n") }]);
  expect(map.edges.filter(edge => edge.kind === "references")).toEqual([]);
  expect(map.gaps.filter(gap => gap.kind === "references").map(gap => [evidence(gap.evidenceIds[0])?.startLine, gap.reason])).toEqual([
    [2, "Создание таблицы с внешним ключом SQLite условно (IF NOT EXISTS)"],
    [3, "Целевая таблица внешнего ключа SQLite объявлена условно (IF NOT EXISTS)"],
  ]);
  expect(map.edges.filter(edge => edge.kind === "reads")).toEqual([expect.objectContaining({
    source: "file:" + path, target: "symbol:" + path + ":2:1:child",
  })]);
});

it("открывает физические строки INSERT, UPDATE и DELETE и сохраняет пробел для неизвестной таблицы", async () => {
  const path = "db/writes.sql";
  const { project: { map }, evidence } = await importTestProject([{ name: path, text: [
    "CREATE TABLE stock (id INTEGER PRIMARY KEY);",
    "INSERT INTO stock VALUES (10);",
    "UPDATE main.stock SET id = 11;",
    "DELETE FROM stock WHERE id = 11;",
    "DELETE FROM missing;",
  ].join("\n") }]);
  const target = map.nodes.find(node => node.kind === "storage" && node.name === "stock");
  expect(map.edges.map(edge => [edge.kind, edge.target, edge.evidenceIds.map(id => evidence(id)?.startLine)])).toEqual([
    ["writes", target?.id, [2, 1]],
    ["writes", target?.id, [3, 1]],
    ["writes", target?.id, [4, 1]],
  ]);
  expect(map.gaps.map(gap => [gap.kind, evidence(gap.evidenceIds[0])?.startLine])).toEqual([["writes", 5]]);
  expect(map.externals).toEqual([]);
});
