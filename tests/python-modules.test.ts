import { expect, it } from "vitest";
import { importTestProject } from "./fixtures/import-project.js";

it("указывает подмодуль и сохраняет два пробела на одной строке", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "main.py", text: "from scripts import query\nfrom scripts import a, b" },
    { name: "scripts/query.py", text: "def run(): pass" },
  ]);
  expect.soft(map.edges).toEqual([expect.objectContaining({ label: "Импортирует scripts.query", target: "file:scripts/query.py" })]);
  expect.soft(map.gaps.map(gap => [gap.reference, evidence(gap.evidenceIds[0])?.startLine])).toEqual([
    ["Импортирует scripts.a", 2], ["Импортирует scripts.b", 2],
  ]);
});

it.each(["", "outer/repo/"])("находит модуль namespace-пакета в ZIP %s", async (prefix) => {
  const path = prefix + "main.py";
  const importLine = "from scripts import query as scenario";
  const { project: { map }, evidence } = await importTestProject([
    { name: path, text: ["# demo", importLine, "import json", "import requests", "from . import missing"].join("\n") },
    { name: prefix + "scripts/query.py", text: "def run(): pass\n" },
  ]);
  expect(map.edges).toEqual([expect.objectContaining({
    source: "file:" + path, target: "file:" + prefix + "scripts/query.py", kind: "imports",
  })]);
  expect(evidence(map.edges[0].evidenceIds[0])).toMatchObject({ path, startLine: 2, endLine: 2, lines: [importLine] });
  expect(map.externals?.map(({ reference }) => reference)).toEqual(["json", "requests"]);
  expect(map.externals?.map(({ evidenceIds }) => evidence(evidenceIds[0])?.startLine)).toEqual([3, 4]);
  expect(map.gaps.map(({ evidenceIds }) => evidence(evidenceIds[0])?.startLine)).toEqual([5]);
});

it.each([
  ["src", '[project]\nname = "demo"'],
  ["lib", '[tool.setuptools]\npackage-dir = {"" = "lib"}'],
  ["lib", '[tool.setuptools.package-dir]\n"" = "lib"'],
])("учитывает корень %s из проекта с pyproject.toml", async (root, manifest) => {
  const base = "outer/repo/";
  const path = base + root + "/app/entry.py";
  const { project: { map }, evidence } = await importTestProject([
    { name: base + "pyproject.toml", text: manifest },
    { name: path, text: "from app import feature\nfrom . import feature\nfrom ..wrong import feature" },
    { name: base + root + "/app/__init__.py", text: "" },
    { name: base + root + "/app/feature.py", text: "def run(): pass" },
    { name: base + root + "/wrong.py", text: "feature = 1" },
  ]);
  expect(map.edges.map(({ target }) => target)).toEqual(Array(2).fill("file:" + base + root + "/app/feature.py"));
  expect(map.edges.map(({ evidenceIds }) => evidence(evidenceIds[0])?.startLine)).toEqual([1, 2]);
  expect(map.gaps.map(({ evidenceIds }) => evidence(evidenceIds[0])?.startLine)).toEqual([3]);
});

it("оставляет конфликт корней и одноимённый атрибут пробелами", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "outer/repo/pyproject.toml", text: '[project]\nname = "demo"' },
    { name: "outer/repo/main.py", text: "from scripts import query as scenario\nimport duplicate" },
    { name: "outer/repo/scripts/__init__.py", text: "query = 1" },
    { name: "outer/repo/scripts/query.py", text: "def run(): pass" },
    { name: "outer/repo/duplicate.py", text: "" },
    { name: "outer/repo/src/duplicate.py", text: "" },
  ]);
  expect(map.edges).toEqual([]);
  expect(map.externals).toEqual([]);
  expect(map.gaps.map(({ evidenceIds, reason }) => [evidence(evidenceIds[0])?.startLine, reason])).toEqual([
    [1, expect.stringContaining("Атрибут пакета")],
    [2, expect.stringContaining("Несколько локальных модулей")],
  ]);
});

it("сохраняет строки вложенного импорта и объявления без связей вызовов", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "pkg/__init__.py", text: "from . import feature" },
    { name: "pkg/feature.py", text: [
      "@decorator", "def run():", "    def helper(): pass", "    helper()",
      "    from . import sibling", "    return sibling.load()", "class Runner:", "    def run(self): pass",
    ].join("\n") },
    { name: "pkg/sibling.py", text: "def load(): pass" },
  ]);
  expect(map.edges.map(({ kind, target, evidenceIds }) => [kind, target, evidence(evidenceIds[0])?.startLine])).toEqual([
    ["imports", "file:pkg/feature.py", 1],
    ["imports", "file:pkg/sibling.py", 5],
  ]);
  const declarations = map.nodes.filter(({ path, kind }) => path === "pkg/feature.py" && kind !== "file");
  expect(declarations.map(({ name, evidenceIds }) => [name, evidence(evidenceIds[0])?.startLine])).toEqual([
    ["run", 1], ["Runner", 7],
  ]);
  expect(map.gaps).toEqual([]);
});
