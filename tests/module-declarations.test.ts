import { expect, it } from "vitest";
import type { GraphEdge } from "../src/domain/map-schema.js";
import { importTestProject } from "./fixtures/import-project.js";

type Imported = Awaited<ReturnType<typeof importTestProject>>;

function checkEdge(result: Imported, source: string, target: string, kind: GraphEdge["kind"], line: string) {
  const edges = result.project.map.edges.filter((edge) =>
    edge.source === "file:" + source && edge.target === target && edge.kind === kind);
  expect(edges).toHaveLength(1);
  expect(edges[0].evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])).toContain(line);
  return edges[0];
}

it("группирует распределённые пакеты по каталогам и пропускает комментарии в именах Java", async () => {
  const result = await importTestProject([
    { name: "Main.java", text: "package demo.pkg;\nimport /* note */ demo.pkg.*;\nimport demo./* note */pkg.Api;\nimport demo.pkg.Duplicate;\nimport static demo.pkg.Api.*;" },
    { name: "src/main/java/demo/pkg/Api.java", text: "package /* note */ demo.pkg;\nclass Api {}\nclass Duplicate {}" },
    { name: "src/main/java/demo/pkg/Extra.java", text: "package demo.pkg; class Extra {}" },
    { name: "src/test/java/demo/pkg/TestApi.java", text: "package demo /* note */ . pkg;\nclass TestApi {}\nclass Duplicate {}" },
    { name: "src/main/java/other/Unused.java", text: "package other; class Unused {}" },
    { name: "Main.cs", text: "using Local /* note */ .Models;\nusing Item = Local.Models.Duplicate;" },
    { name: "Models/User.cs", text: "namespace Local.Models; class User {} class Duplicate {}" },
    { name: "Models/Extra.cs", text: "namespace Local.Models; class Extra {}" },
    { name: "Models/Internal/Order.cs", text: "namespace Local.Models { class Order {} class Duplicate {} }" },
  ]);
  const { map } = result.project;
  expect.soft(map.edges.map(({ source, target, evidenceIds }) => [source, target, result.evidence(evidenceIds[0])?.startLine])).toEqual([
    ["file:Main.cs", "directory:Models", 1],
    ["file:Main.cs", "directory:Models/Internal", 1],
    ["file:Main.java", "directory:src/main/java/demo/pkg", 2],
    ["file:Main.java", "directory:src/test/java/demo/pkg", 2],
    ["file:Main.java", "file:src/main/java/demo/pkg/Api.java", 3],
    ["file:Main.java", "file:src/main/java/demo/pkg/Api.java", 5],
  ]);
  expect.soft(map.gaps.map(gap => [gap.source, result.evidence(gap.evidenceIds[0])?.startLine])).toEqual([
    ["file:Main.cs", 2], ["file:Main.java", 4],
  ]);
  expect.soft(map.externals).toEqual([]);
});

it("сохраняет файловый импорт одного типа и пропускает каталог только с самим импортёром", async () => {
  const result = await importTestProject([
    { name: "Main.java", text: "import single.*; class Main {}" },
    { name: "single/Type.java", text: "package single; class Type {}" },
    { name: "Models/Main.cs", text: "using Local.Models; namespace Local.Models; class Main {}" },
    { name: "Models/Other/Type.cs", text: "namespace Local.Models; class Type {}" },
    { name: "Self.cs", text: "using Alone; namespace Alone; class Self {}" },
  ]);
  expect(result.project.map.edges.map(({ source, target }) => [source, target])).toEqual([
    ["file:Main.java", "file:single/Type.java"], ["file:Models/Main.cs", "directory:Models/Other"],
  ]);
  expect(result.project.map.gaps).toEqual([]);
});

it("переходит из стандартного модуля Rust и оставляет конфликт путей пробелом", async () => {
  const result = await importTestProject([
    { name: "crate/src/lib.rs", text: '#![allow(dead_code)]\npub mod worker;\nmod both;\n#[path = "custom.rs"]\nmod overridden;\n' },
    { name: "crate/src/worker.rs", text: "pub fn run() {}\n" },
    { name: "crate/src/both.rs", text: "" }, { name: "crate/src/both/mod.rs", text: "" },
    { name: "crate/src/overridden.rs", text: "" }, { name: "crate/src/custom.rs", text: "" },
    { name: "conditional/src/lib.rs", text: "#![cfg(any())]\nmod worker;\n" },
    { name: "conditional/src/worker.rs", text: "" },
  ]);
  checkEdge(result, "crate/src/lib.rs", "file:crate/src/worker.rs", "imports", "pub mod worker;");
  expect(result.project.map.edges).toHaveLength(1);
  expect(result.project.map.gaps.flatMap((gap) => gap.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])))
    .toContain("mod both;");
});

it("разрешает независимые от lint и feature моды Rust, оставляя условные пути пробелами", async () => {
  const result = await importTestProject([
    { name: "crate/src/lib.rs", text: [
      '#![cfg_attr(feature = "lint-profile", allow(dead_code))]',
      '#![cfg_attr(nightly, feature(error_generic_member_access), cfg_attr(strict, deny(unused_mut)))]',
      '#[cfg_attr(trace, doc = "Local module")]',
      "mod error;",
      "#[cfg(unknown)]",
      "mod nightly;",
      '#[cfg_attr(alternate, path = "alternate.rs")]',
      "mod relocated;",
      "#[cfg_attr(a, cfg_attr(b, cfg(unknown)))]",
      "mod nested;",
      "#[cfg_attr(on, some_macro)]",
      "mod opaque;",
      "mod both;",
    ].join("\n") },
    ...["error.rs", "nightly.rs", "relocated.rs", "alternate.rs", "nested.rs", "opaque.rs", "both.rs", "both/mod.rs"]
      .map((name) => ({ name: "crate/src/" + name, text: "\n" })),
    { name: "other/src/lib.rs", text: "#![cfg_attr(profile, cfg(unknown))]\nmod worker;\n" },
    { name: "other/src/worker.rs", text: "\n" },
  ]);
  const edge = checkEdge(result, "crate/src/lib.rs", "file:crate/src/error.rs", "imports", "mod error;");
  expect(result.evidence(edge.evidenceIds[0])).toMatchObject({
    path: "crate/src/lib.rs", startLine: 4, endLine: 4, lines: ["mod error;"],
  });
  expect(result.project.map.edges).toHaveLength(1);
  expect(result.project.map.gaps.map((gap) => [
    result.evidence(gap.evidenceIds[0])?.lines[0], gap.reason,
  ])).toEqual([
    ["mod nightly;", "Основание пути или атрибут модуля не установлены"],
    ["mod relocated;", "Основание пути или атрибут модуля не установлены"],
    ["mod nested;", "Основание пути или атрибут модуля не установлены"],
    ["mod opaque;", "Основание пути или атрибут модуля не установлены"],
    ["mod both;", "В снимке несколько возможных файлов"],
    ["mod worker;", "Основание пути или атрибут модуля не установлены"],
  ]);
});

it("подтверждает crate и super по именам в корневом и родительском файлах Rust", async () => {
  const logger = "pub fn logger() {}";
  const level = "pub enum Level { Info }";
  const metadata = "pub struct Metadata;";
  const record = "pub struct Record;";
  const reexport = "use std::io as reexported;";
  const exported = ["#[macro_export]", "macro_rules! exported { () => {} }"];
  const declarations = [
    "#[inline]", "#[must_use]", "#[track_caller]", logger,
    "#[derive(Clone, Debug)]", "#[non_exhaustive]", level,
    "#[derive(Clone, Debug)]", metadata, "#[derive(Clone, Debug)]", record,
    reexport, ...exported,
    '#[cfg(feature = "kv")]', "#[inline]", "pub fn conditional_logger() {}",
    "#[inline]", "#[custom_attr]", "pub fn custom_logger() {}",
  ];
  const result = await importTestProject([
    { name: "src/lib.rs", text: ["mod parent;", "#[cfg(feature = \"kv\")]", "mod kv;", ...declarations,
      "macro_rules! textualOnly { () => {} }"].join("\n") },
    { name: "src/kv.rs", text: "pub fn enabled() {}" },
    { name: "src/parent.rs", text: "mod child;\n#[deprecated]\npub const LIMIT: u8 = 5;" },
    { name: "src/parent/child.rs", text: [
      "use crate::{logger, Level, Metadata, Record, reexported, exported, Missing, kv};",
      "use super::{LIMIT, Unknown};",
      "use crate::{textualOnly, conditional_logger, custom_logger};",
    ].join("\n") },
  ]);
  const { edges, gaps } = result.project.map;
  const child = "file:src/parent/child.rs";
  expect(edges.filter(edge => edge.source === child).map(edge => [
    edge.label, edge.target,
    result.evidence(edge.evidenceIds.at(-1)!)?.lines,
  ])).toEqual([
    ["Импортирует Rust crate::logger", "file:src/lib.rs", [logger]],
    ["Импортирует Rust crate::Level", "file:src/lib.rs", [level]],
    ["Импортирует Rust crate::Metadata", "file:src/lib.rs", [metadata]],
    ["Импортирует Rust crate::Record", "file:src/lib.rs", [record]],
    ["Импортирует Rust crate::reexported", "file:src/lib.rs", [reexport]],
    ["Импортирует Rust crate::exported", "file:src/lib.rs", exported],
    ["Импортирует Rust super::LIMIT", "file:src/parent.rs", ["pub const LIMIT: u8 = 5;"]],
  ]);
  expect(gaps.filter(gap => gap.source === child).map(gap => gap.reference)).toEqual([
    "Импортирует Rust crate::Missing", "Импортирует Rust crate::kv", "Импортирует Rust super::Unknown",
    "Импортирует Rust crate::textualOnly", "Импортирует Rust crate::conditional_logger", "Импортирует Rust crate::custom_logger",
  ]);
});

it("разрешает буквальный require_relative в Ruby с точными строками", async () => {
  const result = await importTestProject([
    { name: "app/entry.rb", text: "require_relative '../lib/worker'\nrequire_relative feature\nobj.require_relative 'missing'\n" },
    { name: "lib/worker.rb", text: "class Worker; end\n" },
    { name: "alternate/worker.rb", text: "" },
    { name: "app/custom.rb", text: "def require_relative(name); end\nrequire_relative '../lib/worker'\n" },
    { name: "app/removed.rb", text: "undef require_relative\nrequire_relative '../lib/worker'\n" },
    { name: "app/aliased.rb", text: "alias :require_relative :puts\nrequire_relative '../lib/worker'\n" },
  ]);
  checkEdge(result, "app/entry.rb", "file:lib/worker.rb", "loads", "require_relative '../lib/worker'");
  expect(result.project.map.edges).toHaveLength(1);
  expect(result.project.map.gaps.flatMap((gap) => gap.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])))
    .toContain("require_relative feature");
});

it("разрешает явный импорт Kotlin к одному объявлению пакета", async () => {
  const result = await importTestProject([
    { name: "app/Main.kt", text: "package demo\nimport tools.Widget\nimport tools.Duplicate\nimport tools.Hidden\n" },
    { name: "lib/First.kt", text: "package tools\nclass Widget\nclass Duplicate\nprivate class Hidden\n" },
    { name: "lib/Second.kt", text: "package tools\nclass Duplicate\n" },
    { name: "other/Widget.kt", text: "package other\nclass Widget\n" },
  ]);
  const widget = result.project.map.nodes.find((node) => node.path === "lib/First.kt" && node.name === "Widget");
  expect(widget?.kind).toBe("class");
  checkEdge(result, "app/Main.kt", "file:lib/First.kt", "imports", "import tools.Widget");
  expect(result.project.map.edges).toHaveLength(1);
  expect(result.project.map.gaps.flatMap((gap) => gap.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])))
    .toEqual(expect.arrayContaining(["import tools.Duplicate", "import tools.Hidden"]));
});

it("учитывает свойства и псевдонимы типов при разрешении импорта Kotlin", async () => {
  const result = await importTestProject([
    { name: "Main.kt", text: "package app\nimport tools.answer\nimport tools.Name\nimport tools.safe\nval selected = answer\n" },
    { name: "Functions.kt", text: "package tools\nfun answer(): Int = 42\nfun Name() = 0\nfun safe() = 1\n" },
    { name: "Others.kt", text: "package tools\nval `answer`: Int = 7\ntypealias Name = Int\nprivate val safe = 1\n" },
  ]);
  const safe = result.project.map.nodes.find((node) => node.path === "Functions.kt" && node.name === "safe");
  expect(safe).toBeDefined();
  checkEdge(result, "Main.kt", "file:Functions.kt", "imports", "import tools.safe");
  expect(result.project.map.edges).toHaveLength(1);
  expect(result.project.map.gaps.flatMap((gap) => gap.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])))
    .toEqual(expect.arrayContaining(["import tools.answer", "import tools.Name"]));
});

it("читает локальные объявления скрипта Kotlin и его импорты из обычного пакета", async () => {
  const result = await importTestProject([
    { name: "Main.kt", text: "package app\nimport tools.scriptOnly\n" },
    { name: "Tools.kts", text: "package tools\nimport lib.Tool\nfun scriptOnly() = 42\n" },
    { name: "Tool.kt", text: "package lib\nclass Tool\n" },
  ]);
  const local = result.project.map.nodes.find((node) => node.name === "scriptOnly" && node.kind === "function");
  expect(result.evidence(local!.evidenceIds[0])?.lines).toEqual(["fun scriptOnly() = 42"]);
  checkEdge(result, "Tools.kts", "file:Tool.kt", "imports", "import lib.Tool");
  expect(result.project.map.edges).toHaveLength(1);
  expect(result.project.map.gaps.flatMap((gap) => gap.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])))
    .toContain("import tools.scriptOnly");
});

it("группирует wildcard-импорты Kotlin по каталогам как Java и C#", async () => {
  const result = await importTestProject([
    { name: "app/Main.kt", text: "package app\nimport demo.pkg.*\n" },
    { name: "core/src/A.kt", text: "package demo.pkg\nclass A\n" },
    { name: "core/src/B.kt", text: "package demo.pkg\nclass B\n" },
    { name: "ext/src/C.kt", text: "package demo.pkg\nclass C\n" },
    { name: "solo/Only.kt", text: "package solo\nimport solo.*\nclass Only\n" },
  ]);
  expect(result.project.map.edges.map(({ source, target }) => [source, target])).toEqual([
    ["file:app/Main.kt", "directory:core/src"],
    ["file:app/Main.kt", "directory:ext/src"],
  ]);
  expect(result.project.map.gaps).toEqual([]);
});

it("извлекает безусловные таргеты из изменяемого Package.swift по точным строкам", async () => {
  const manifest = [
    "import PackageDescription",
    'let packageName = "Tool"',
    "var package = Package(name: packageName, targets: [",
    '    .target(name: "Core", path: "Modules/Core Source"),',
    '    .plugin(name: "Check", capability: .buildTool()),',
    '    .binaryTarget(name: "Artifact", path: "Artifact.xcframework"),',
    '    .executableTarget(name: "default-as-flag"),',
    '    .macro(name: "Macro", dependencies: []),',
    '    .testTarget(name: "CoreTests"),',
    '    .target(name: "Duplicate"),',
    '    .target(name: "Duplicate", path: "Other"),',
    "])",
    "#if os(macOS)",
    'package.targets.append(.target(name: "Platform"))',
    "#endif",
  ];
  const path = "repo/Examples/Main.swift";
  const result = await importTestProject([
    { name: "repo/Package.swift", text: manifest.join("\n") },
    { name: path, text: "import Core\nimport Macro\nimport CoreTests\nimport Duplicate\nimport Platform" },
    ...["Modules/Core Source/Core.swift", "Sources/Macro/Macro.swift", "Tests/CoreTests/CoreTests.swift",
      "Sources/Duplicate/Duplicate.swift", "Other/Duplicate.swift", "Sources/Platform/Platform.swift"]
      .map(name => ({ name: "repo/" + name, text: "struct Value {}" })),
  ]);
  for (const [name, dir, line] of [
    ["Core", "Modules/Core Source", 4], ["Macro", "Sources/Macro", 8], ["CoreTests", "Tests/CoreTests", 9],
  ] as const) {
    const edge = checkEdge(result, path, "directory:repo/" + dir, "imports", "import " + name);
    expect(edge.evidenceIds.map(result.evidence)).toContainEqual(expect.objectContaining({
      path: "repo/Package.swift", startLine: line, endLine: line, lines: [manifest[line - 1]],
    }));
  }
  expect(result.project.map.edges).toHaveLength(3);
  expect(result.project.map.gaps.map(gap => gap.reference)).toEqual(["Импортирует Duplicate", "Импортирует Platform"]);
  expect(result.project.map.gaps[0].evidenceIds.flatMap(id => result.evidence(id)?.lines ?? []))
    .toEqual(["import Duplicate", manifest[9], manifest[10]]);
});

it("открывает разные определения Swift с одинаковым именем", async () => {
  const result = await importTestProject([
    { name: "First.swift", text: "func render() -> Int {\n  return 1\n}\n" },
    { name: "Second.swift", text: "func render() -> Int {\n  return 2\n}\n" },
  ]);
  const symbols = result.project.map.nodes.filter((item) => item.kind === "function" && item.name === "render");
  expect(symbols).toHaveLength(2);
  expect(new Set(symbols.map((item) => item.id)).size).toBe(2);
  for (const symbol of symbols) {
    expect(result.evidence(symbol.evidenceIds[0])).toMatchObject({
      path: symbol.path, startLine: 1, endLine: 3,
      lines: ["func render() -> Int {", symbol.path === "First.swift" ? "  return 1" : "  return 2", "}"],
    });
  }
  expect(result.project.map.edges).toEqual([]);
});

it("открывает CREATE TABLE SQLite из прямого SELECT в пределах одного скрипта", async () => {
  const result = await importTestProject([
    { name: "db/init.sql", text: [
      "CREATE TABLE main.accounts (id INTEGER);",
      "SELECT id FROM main.accounts;",
      "SELECT id FROM archive.accounts;",
      "WITH accounts AS (SELECT 1 AS id) SELECT id FROM accounts;",
      "SELECT * FROM missing;",
      "DELETE FROM main.accounts;",
    ].join("\n") },
    { name: "other/init.sql", text: "CREATE TABLE accounts (id INTEGER);\nCREATE TABLE missing (id INTEGER);" },
  ]);
  const table = result.project.map.nodes.find((item) => item.path === "db/init.sql" && item.kind === "storage" && item.name === "accounts");
  expect(table).toBeDefined();
  const edge = checkEdge(result, "db/init.sql", table!.id, "reads", "SELECT id FROM main.accounts;");
  expect(edge.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])).toContain("CREATE TABLE main.accounts (id INTEGER);");
  checkEdge(result, "db/init.sql", table!.id, "writes", "DELETE FROM main.accounts;");
  expect(result.project.map.edges).toHaveLength(2);
  expect(result.project.map.coverage.find((item) => item.path === "db/init.sql")?.reason).toBeTruthy();
  expect(result.project.map.gaps.flatMap((gap) => gap.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])))
    .toContain("SELECT id FROM archive.accounts;");
  expect(result.project.map.gaps.flatMap((gap) => gap.evidenceIds.flatMap((id) => result.evidence(id)?.lines ?? [])))
    .not.toContain("DELETE FROM main.accounts;");
});

it("сохраняет SQLite-таблицы со встроенными COLLATE и после CREATE INDEX", async () => {
  const path = "db/catalog.sql";
  const ddl = [
    "CREATE TABLE IF NOT EXISTS catalog (",
    "  manufacturer TEXT NOT NULL COLLATE NOCASE, code TEXT NOT NULL COLLATE BINARY,",
    "  description TEXT NOT NULL COLLATE RTRIM,",
    "  oem TEXT NOT NULL collate nocase",
    ");",
    "CREATE INDEX IF NOT EXISTS catalog_oem ON catalog(oem);",
    "CREATE TABLE IF NOT EXISTS images (url TEXT NOT NULL COLLATE BINARY);",
  ];
  const result = await importTestProject([{ name: path, text: [...ddl, "SELECT * FROM catalog;", "SELECT * FROM images;"].join("\n") }]);
  const { map } = result.project;
  expect(map.coverage).toContainEqual({ path, status: "analyzed", reason: null });
  const tables = map.nodes.filter((item) => item.kind === "storage");
  expect(tables.map((item) => item.name)).toEqual(["catalog", "images"]);
  const read = checkEdge(result, path, tables[0].id, "reads", "SELECT * FROM catalog;");
  expect(read.evidenceIds.map(result.evidence)).toContainEqual(expect.objectContaining({
    path, startLine: 1, endLine: 5, lines: ddl.slice(0, 5),
  }));
  checkEdge(result, path, tables[1].id, "reads", "SELECT * FROM images;");
});

it("не связывает SELECT с лексически повреждённым числом или BLOB", async () => {
  const result = await importTestProject(["12abc", "X'GG'", "X'CAFE'"].map((value, i) => ({
    name: i + ".sql", text: "CREATE TABLE items(id INTEGER);\nSELECT " + value + " FROM items;",
  })));
  const { coverage, edges } = result.project.map;
  expect(coverage.map(c => c.status)).toEqual(["syntax-error", "syntax-error", "analyzed"]);
  expect(coverage[0].reason).toContain("строки 2");
  expect(coverage[1].reason).toContain("строки 2");
  expect(edges.filter(e => e.kind === "reads").map(e => e.source)).toEqual(["file:2.sql"]);
});

it("разбирает ограничения STRICT, виртуальную таблицу, триггер и именованные параметры SQLite", async () => {
  const schema = [
    "CREATE TABLE docs (",
    "  id INTEGER PRIMARY KEY,",
    "  name TEXT DEFAULT 'hi' NOT NULL COLLATE NOCASE CHECK(length(name) BETWEEN 1 AND 255)",
    ") STRICT;",
    "CREATE TABLE tags (value TEXT CHECK(value NOT GLOB '*[0-9]*'));",
    "SELECT name FROM docs WHERE id = :id;",
    "CREATE VIRTUAL TABLE search USING fts5(name);",
    "CREATE TRIGGER index_doc AFTER INSERT ON docs BEGIN INSERT INTO search VALUES (new.name); END;",
    "PRAGMA user_version = 1;",
  ];
  const lookup = [
    "WITH candidates AS MATERIALIZED (SELECT id FROM docs WHERE id >= :floor)",
    "SELECT * FROM candidates LIMIT :count;",
  ];
  const result = await importTestProject([
    { name: "db/schema.sql", text: schema.join("\n") },
    { name: "db/search.sql", text: lookup.join("\n") },
  ]);
  const { map } = result.project;
  expect(map.coverage.every((file) => file.status === "analyzed")).toBe(true);
  const tables = map.nodes.filter((node) => node.kind === "storage");
  expect(tables.map((node) => node.name)).toEqual(["docs", "tags"]);
  const edge = checkEdge(result, "db/schema.sql", tables[0].id, "reads", schema[5]);
  expect(edge.evidenceIds.map(result.evidence)).toContainEqual(expect.objectContaining({ startLine: 1, endLine: 4, lines: schema.slice(0, 4) }));
  expect(map.edges).toHaveLength(1);
  expect(map.gaps.some((gap) => gap.source === "file:db/search.sql" && gap.kind === "reads")).toBe(true);
});

it("не подменяет функцию таблицей и сохраняет пробелы для составных запросов и временной схемы", async () => {
  const result = await importTestProject([{ name: "names.sql", text: [
    "CREATE TABLE items (id INTEGER);",
    "SELECT * FROM items();",
    "SELECT * FROM items(1);",
    "SELECT * FROM (SELECT * FROM items) AS items;",
    "SELECT * FROM items JOIN items AS other;",
    "SELECT * FROM items UNION SELECT * FROM items;",
    "CREATE TEMP TABLE items (other TEXT);",
    "SELECT * FROM items;",
  ].join("\n") }]);
  const { map } = result.project;
  expect(map.coverage[0].status).toBe("analyzed");
  expect(map.edges).toEqual([]);
  expect(map.nodes.filter((node) => node.kind === "storage")).toHaveLength(2);
  const lines = new Set(map.gaps.flatMap((gap) => gap.evidenceIds.map((id) => result.evidence(id)?.startLine)));
  expect(lines).toEqual(new Set([2, 3, 4, 5, 6, 8]));
});

it("сохраняет строки и отличает COLLATE BINARY от типа, комментария и строки", async () => {
  const path = "db/names.sql";
  const ddl = [
    "CREATE TABLE names (",
    "  -- COLLATE BINARY",
    "  display_name TEXT COLLATE binary,",
    "  payload BINARY, memo TEXT DEFAULT 'COLLATE BINARY', tag TEXT COLLATE application_order",
    ");",
  ];
  const result = await importTestProject([
    { name: path, text: ["-- Поиск 🔎", ...ddl, "SELECT * FROM names;"].join("\n") },
  ]);
  const table = result.project.map.nodes.find((node) => node.kind === "storage" && node.name === "names");
  expect(table).toBeDefined();
  const read = checkEdge(result, path, table!.id, "reads", "SELECT * FROM names;");
  expect(read.evidenceIds.map(result.evidence)).toContainEqual(expect.objectContaining({
    path, startLine: 2, endLine: 6, lines: ddl,
  }));
});

it("не скрывает ошибки рядом с COLLATE и не подтверждает неоднозначную таблицу", async () => {
  const bad = [
    "CREATE TABLE partial (name TEXT NOT NULL COLLATE);",
    "CREATE TABLE bad (name TEXT NOT NULL COLLATE NOCASE, id INTEGER DEFAULT);",
    "CREATE TABLE broken (name TEXT NOT NULL COLLATE NOCASE;",
    "CREATE TABLE broken (name TEXT NOT COLLATE BINARY NULL);",
    "CREATE TABLE broken (id INTEGER DEFAULT);\nCREATE TABLE later (name TEXT NOT NULL COLLATE BINARY);",
    "CREATE TABLE earlier (name TEXT NOT NULL COLLATE BINARY);\nSELECT * FROM earlier WHERE 1 = ;",
    "CREATE TABLE broken (name TEXT NOT NULL COLLATE application_order CHECK (name = ));",
  ];
  const result = await importTestProject([
    ...bad.map((text, index) => ({ name: index + ".sql", text: text + "\nSELECT * FROM missing;" })),
    { name: "repeated.sql", text: [
      "CREATE TABLE IF NOT EXISTS catalog (id INTEGER);",
      "CREATE TABLE IF NOT EXISTS catalog (name TEXT);",
      "SELECT * FROM catalog;",
    ].join("\n") },
    { name: "changed.sql", text: [
      "CREATE TABLE IF NOT EXISTS catalog (id INTEGER);",
      "DROP TABLE catalog;",
      "CREATE TABLE catalog (name TEXT);",
      "SELECT * FROM catalog;",
    ].join("\n") },
  ]);
  const { map } = result.project;
  expect(map.coverage.filter((item) => item.status === "syntax-error").map((item) => item.path))
    .toEqual(bad.map((_, index) => index + ".sql"));
  expect(map.nodes.filter((item) => item.kind === "storage" && /^\d/.test(item.path))).toEqual([]);
  expect(map.edges.filter((edge) => edge.kind === "reads")).toEqual([]);
  expect(map.gaps.filter((gap) => gap.kind === "reads").map((gap) => gap.source).sort())
    .toEqual(["file:changed.sql", "file:repeated.sql"]);
});
