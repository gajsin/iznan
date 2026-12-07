import { expect, it } from "vitest";
import { importTestProject } from "./fixtures/import-project.js";

type Imported = Awaited<ReturnType<typeof importTestProject>>;

function checkFileEdges(result: Imported, path: string, expected: [string, string][]) {
  const edges = result.project.map.edges.filter((edge) => edge.source === "file:" + path);
  expect(edges.map(({ target, evidenceIds }) => {
    const fragments = evidenceIds.map(result.evidence);
    expect(fragments[0]?.path).toBe(path);
    return [target, fragments[0]?.lines.join("\n")];
  })).toEqual(expected);
}

function checkGaps(result: Imported, path: string, lines: string[]) {
  const gaps = result.project.map.gaps.filter((gap) => gap.source === "file:" + path);
  expect(gaps.map((gap) => {
    expect(gap.reason).toBeTruthy();
    const fragment = result.evidence(gap.evidenceIds[0]);
    expect(fragment?.path).toBe(path);
    return fragment?.lines.join("\n");
  })).toEqual(lines);
}

it.each([["c", "h"], ["cpp", "hpp"]])("читает прямой quoted include в %s и сохраняет строку", async (ext, header) => {
  const source = "src/main." + ext;
  const local = '#include "api.' + header + '"';
  const missing = '#include "absent.h"';
  const ambiguous = '#include "shared.h"';
  const disabled = '#include "inactive.h"';
  const system = "#include <stdio.h>";
  const macro = "#include HEADER";
  const result = await importTestProject([
    { name: source, text: [local, system, macro, missing, ambiguous, "#if 0", disabled, "#endif",
      '// #include "shared.h"', "struct State { int id; };", "int run(void) { return 0; }", ""].join("\n") },
    { name: "src/eof." + ext, text: local },
    ...["src/api." + header, "other/api." + header, "inc1/shared.h", "inc2/shared.h", "src/inactive.h"]
      .map((name) => ({ name, text: "\n" })),
  ]);
  checkFileEdges(result, source, [["file:src/api." + header, local]]);
  checkFileEdges(result, "src/eof." + ext, [["file:src/api." + header, local]]);
  checkGaps(result, source, [macro, missing, ambiguous, disabled]);
  const externals = result.project.map.externals ?? [];
  expect(externals).toEqual([expect.objectContaining({ source: "file:" + source, reference: "<stdio.h>" })]);
  expect(result.evidence(externals[0].evidenceIds[0])).toMatchObject({ path: source, startLine: 2, lines: [system] });
  const declarations = result.project.map.nodes.filter(node => node.path === source && node.kind !== "file");
  expect(declarations.map(node => [node.name, result.evidence(node.evidenceIds[0])?.startLine])).toEqual([["State", 10], ["run", 11]]);
});

it("сохраняет только доказанный include перед ошибкой C++", async () => {
  const direct = '#include "visible.hpp"';
  const conditional = '#include "conditional.hpp"';
  const after = '#include "after.hpp"';
  const path = "src/main.cpp";
  const result = await importTestProject([
    { name: path, text: [direct, "#if FLAG", conditional, "#endif", "int broken( {", after].join("\n") },
    ...["visible", "conditional", "after"].map(name => ({ name: "src/" + name + ".hpp", text: "" })),
  ]);
  checkFileEdges(result, path, [["file:src/visible.hpp", direct]]);
  checkGaps(result, path, [conditional, after]);
  expect(result.project.map.coverage.find(file => file.path === path)?.status).toBe("syntax-error");
});

it("разбирает заголовок C++ с файловым guard и сохраняет include до ошибки в его теле", async () => {
  const direct = '#include "visible.h"';
  const conditional = '#include "conditional.h"';
  const system = "#include <cstddef>";
  const after = '#include "after.h"';
  const namespace = "namespace lib { template <class T> T start(T value) { return value; } }";
  const guard = ["// Header", "#ifndef API_H", "// File guard", "#define API_H", direct, system,
    "#ifndef FEATURE", conditional, "#endif", namespace];
  const result = await importTestProject([
    { name: "src/api.h", text: [...guard, "#endif"].join("\n") },
    { name: "src/broken.h", text: [...guard, "int broken = ;", after, "#endif"].join("\n") },
    { name: "src/c-only.h", text: "struct State { int id; };" },
    ...["visible", "conditional", "after"].map(name => ({ name: "src/" + name + ".h", text: "" })),
  ]);
  const { map } = result.project;
  expect(map.coverage.find(file => file.path === "src/api.h")).toMatchObject({ status: "analyzed", language: "C++" });
  expect(map.coverage.find(file => file.path === "src/broken.h")).toMatchObject({
    status: "syntax-error", language: "C++", reason: "Грамматика не разобрала код со строки 11.",
  });
  expect(map.coverage.find(file => file.path === "src/c-only.h")?.language).toBeUndefined();
  const declaration = map.nodes.find(node => node.path === "src/api.h" && node.name === "lib::start");
  expect(result.evidence(declaration!.evidenceIds[0])).toMatchObject({ startLine: 10, lines: [namespace] });
  checkFileEdges(result, "src/api.h", [["file:src/visible.h", direct]]);
  checkFileEdges(result, "src/broken.h", [["file:src/visible.h", direct]]);
  checkGaps(result, "src/api.h", [conditional]);
  checkGaps(result, "src/broken.h", [conditional, after]);
  expect(map.gaps.filter(gap => gap.source === "file:src/broken.h").map(gap => gap.reason)).toEqual([
    "Условие препроцессора не вычисляется", "Область действия директивы не подтверждена после ошибки разбора",
  ]);
  expect(map.externals?.map(({ source, reference }) => [source, reference])).toEqual([
    ["file:src/api.h", "<cstddef>"], ["file:src/broken.h", "<cstddef>"],
  ]);
});

const guardedInclude = '#include "dependency.h"';
it.each([
  ["поздним #define", [guardedInclude, "#define GUARD", "#endif"]],
  ["веткой #else", ["#define GUARD", guardedInclude, "#else", "#endif"]],
  ["веткой #elif", ["#define GUARD", guardedInclude, "#elif FLAG", "#endif"]],
  ["кодом после #endif", ["#define GUARD", guardedInclude, "#endif", "int value;"]],
])("сохраняет условный include в блоке с %s", async (_, body) => {
  const path = "api.h";
  const result = await importTestProject([
    { name: path, text: ["#ifndef GUARD", ...body].join("\n") },
    { name: "dependency.h", text: "" },
  ]);
  checkFileEdges(result, path, []);
  checkGaps(result, path, [guardedInclude]);
  expect(result.project.map.gaps[0].reason).toBe("Условие препроцессора не вычисляется");
});

it("различает пустой текстовый заголовок и пропущенный двоичный файл", async () => {
  const source = "src/main.c";
  const empty = '#include "empty.h"';
  const skipped = '#include "raw.h"';
  const result = await importTestProject([
    { name: source, text: empty + "\n" + skipped }, { name: "src/empty.h", text: "" },
    { name: "src/raw.h", bytes: Buffer.from([0xff]) },
  ]);
  checkFileEdges(result, source, [["file:src/empty.h", empty]]);
  checkGaps(result, source, [skipped]);
});

it("связывает PHP require с __DIR__ и сохраняет вычисляемые подключения как пробелы", async () => {
  const source = "app/main.php";
  const local = "require_once(__DIR__ . '/lib/init.php');";
  const other = ["include $path;", "include './lib/init.php';", "require __DIR__ . '/missing.php';"];
  const result = await importTestProject([
    { name: source, text: ["<?php", local, ...other, "// include 'x';", 'echo "include \'x\';";'].join("\n") },
    { name: "app/lib/init.php", text: "<?php" },
  ]);
  checkFileEdges(result, source, [["file:app/lib/init.php", local]]);
  checkGaps(result, source, other);
});

it("сопоставляет PHP use с локальным файлом по PSR-4 и отделяет внешние типы", async () => {
  const path = "project/src/Mailer.php";
  const contract = "project/src/Token.php";
  const composer = "project/composer.json";
  const local = "use Vendor\\Mail\\Token as Contract;";
  const external = "use Foreign\\Token;";
  const gaps = ["use Vendor\\Mail\\Decoy;", "use Vendor\\Mail\\Missing;"];
  const config = '  "autoload": {"psr-4": {"Vendor\\\\Mail\\\\": ["src/"]}}';
  const result = await importTestProject([
    { name: path, text: ["<?php", "namespace Vendor\\Mail;", local, external, ...gaps, "",
      "class Mailer { static function send() { self::prepare(); } }", "function prepare() {}"].join("\n") },
    { name: contract, text: "<?php\nnamespace Vendor\\Mail;\ninterface Token {}" },
    { name: "project/src/Decoy.php", text: "<?php namespace Other; interface Decoy {}" },
    { name: composer, text: ["{", config, "}"].join("\n") },
  ]);
  checkFileEdges(result, path, [["file:" + contract, local]]);
  checkGaps(result, path, gaps);
  const { map } = result.project;
  expect(map.externals).toEqual([expect.objectContaining({ source: "file:" + path, reference: "Foreign\\Token" })]);
  expect(map.edges[0].evidenceIds.map(result.evidence)).toEqual([
    expect.objectContaining({ path, startLine: 3, endLine: 3 }),
    expect.objectContaining({ path: composer, startLine: 2, endLine: 2 }),
    expect.objectContaining({ path: contract, startLine: 3, endLine: 3 }),
  ]);
  expect(map.nodes.filter(node => node.path === path && node.kind !== "file").map(node => node.name))
    .toEqual(["Vendor\\Mail\\Mailer", "Vendor\\Mail\\prepare"]);
  expect(map.gaps.some(gap => gap.kind === "calls")).toBe(false);
});

it("проверяет все каталоги самого точного префикса PSR-4 и показывает строку выбранной записи", async () => {
  const source = "project/main.php";
  const composer = "project/composer.json";
  const mains = ["use Local\\Api;", "use Local\\TestCase;", "use Local\\Nested\\Tool;"];
  const missing = "use Local\\Missing;";
  const conflict = "use Local\\Conflict;";
  const config = [
    "{",
    '  "extra": {"Local\\\\": "tests/"},',
    '  "autoload": {"psr-4": {',
    '    "Local\\\\": [',
    '      "other/",',
    '      "src/"',
    "    ],",
    '    "Local\\\\Nested\\\\": "special/"',
    "  }},",
    '  "autoload-dev": {"psr-4": {',
    '    "Local\\\\": "tests/"',
    "  }}",
    "}",
  ];
  const result = await importTestProject([
    { name: source, text: ["<?php", ...mains, missing, conflict].join("\n") },
    { name: composer, text: config.join("\n") },
    { name: "project/src/Api.php", text: "<?php namespace Local; class Api {}" },
    { name: "project/tests/TestCase.php", text: "<?php namespace Local; class TestCase {}" },
    { name: "project/src/Nested/Tool.php", text: "<?php namespace Local\\Nested; class Tool {}" },
    { name: "project/special/Tool.php", text: "<?php namespace Local\\Nested; class Tool {}" },
    { name: "project/src/Conflict.php", text: "<?php namespace Local; class Conflict {}" },
    { name: "project/tests/Conflict.php", text: "<?php namespace Local; class Conflict {}" },
  ]);
  checkFileEdges(result, source, [
    ["file:project/src/Api.php", mains[0]], ["file:project/tests/TestCase.php", mains[1]],
    ["file:project/special/Tool.php", mains[2]],
  ]);
  checkGaps(result, source, [missing, conflict]);
  expect(result.project.map.gaps.map(gap => gap.reason)).toEqual([
    "Локальный файл PHP по PSR-4 отсутствует в снимке", "В снимке несколько файлов PHP по PSR-4",
  ]);
  expect(result.project.map.edges.map(edge => result.evidence(edge.evidenceIds[1])))
    .toEqual([6, 11, 8].map(line => expect.objectContaining({ path: composer,
      startLine: line, endLine: line, lines: [config[line - 1]] })));
});

it.each(["source ./lib.sh", '. "./lib.sh"'])("связывает буквальное подключение Shell %s", async (load) => {
  const path = "bin/main.sh";
  const computed = 'source "$config"';
  const result = await importTestProject([
    { name: path, text: ["#!/bin/bash", "read_config() { validate; }", load, computed].join("\n") },
    { name: "bin/lib.sh", text: "validate() { :; }" },
  ]);
  checkFileEdges(result, path, [["file:bin/lib.sh", load]]);
  checkGaps(result, path, [computed]);
  expect(result.project.map.nodes).toContainEqual(expect.objectContaining({ path, kind: "function", name: "read_config" }));
  expect(result.project.map.edges.some(edge => edge.kind === "calls")).toBe(false);
});

it("разбирает Bash без расширения при доказанном shebang и сохраняет ограничения source", async () => {
  const bash = "#!/usr/bin/env -S bash -eu";
  const load = 'source "$(dirname -- "${BASH_SOURCE[0]}")/helper.sh"';
  const result = await importTestProject([
    { name: "bin/script", text: [bash, "set -e", load].join("\n") },
    { name: "bin/helper.sh", text: "#!/bin/bash" },
    { name: "bin/opaque", text: [bash, "cd /", load].join("\n") },
    { name: "bin/other", text: ["#!/bin/dash", load].join("\n") },
  ]);
  expect(result.project.map.coverage).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: "bin/script", status: "analyzed", language: "Shell" }),
    expect.objectContaining({ path: "bin/other", status: "unsupported" }),
  ]));
  checkFileEdges(result, "bin/script", [["file:bin/helper.sh", load]]);
  checkFileEdges(result, "bin/opaque", []);
  checkGaps(result, "bin/opaque", [load]);
});

it("ведёт от Terraform source в каталог снимка и отличает прочий HCL", async () => {
  const source = "infra/main.tf";
  const local = '  source = "./modules/net"';
  const empty = '  source = "./empty/"';
  const external = '  source = "vendor/network/cloud"';
  const other = ['  source = "./missing"', '  source = var.module_path'];
  const block = (name: string, attribute: string) => ['module "' + name + '" {', attribute, "}"].join("\n");
  const result = await importTestProject([
    { name: source, text: [block("net", local), block("empty", empty), block("external", external),
      ...other.map((value, index) => block("other" + index, value)),
      'resource "other" "net" {', local, "}", "# " + local, ""].join("\n") },
    { name: "infra/modules/net/main.tf", text: "locals { enabled = true }\n" },
    { name: "infra/empty/", mode: 0o040755 },
    { name: "infra/example.hcl", text: block("net", local) + "\n" },
  ]);
  checkFileEdges(result, source, [["directory:infra/modules/net", local], ["directory:infra/empty", empty]]);
  checkGaps(result, source, other);
  expect(result.project.map.externals).toEqual([expect.objectContaining({ source: "file:" + source, reference: "vendor/network/cloud" })]);
  expect(result.project.map.nodes.filter(node => node.path === source).map(node => node.name))
    .toEqual(["main.tf", "net", "empty", "external", "other0", "other1", "other.net"]);
  checkFileEdges(result, "infra/example.hcl", []);
  expect(result.project.map.coverage.find(({ path }) => path === "infra/example.hcl")?.reason).toBeTruthy();
});
