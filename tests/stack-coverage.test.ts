import { expect, it } from "vitest";
import type { GraphEdge } from "../src/domain/map-schema.js";
import { importTestProject } from "./fixtures/import-project.js";

it("открывает строки загрузки HTML и импортов JS, TS и TSX из сохранённого ZIP", async () => {
  const sources: Record<string, string[]> = {
    "web/index.html": ["<!doctype html>", '<script type="module" src="./boot.js"></script>'],
    "web/boot.js": ["import { title } from './title.js';", "export function boot() {", "  return title();", "}"],
    "web/title.js": ["export function title() { return 'Каталог'; }"],
    "src/main.ts": ["import { Header as Page } from './Header.js';", "export function mount() {", "  return Page();", "}"],
    "src/Header.tsx": ["import { label } from './label.js';", "export function Header() {", "  return <h1>{label()}</h1>;", "}"],
    "src/label.ts": ["export function label(): string { return 'Каталог'; }"],
  };
  const entries = Object.entries(sources).map(([name, lines]) => ({ name, text: lines.join("\n") }));
  const { project: { map }, evidence } = await importTestProject(entries);
  expect(map.coverage.map(({ status }) => status)).toEqual(entries.map(() => "analyzed"));

  function nodeId(reference: string) {
    const nodes = map.nodes.filter((node) => (node.kind === "file" ? node.path : node.name) === reference);
    expect(nodes, reference).toHaveLength(1);
    return nodes[0].id;
  }
  function lines(kind: GraphEdge["kind"], from: string, to: string) {
    const source = nodeId(from);
    const target = nodeId(to);
    const edges = map.edges.filter((edge) => edge.kind === kind && edge.source === source && edge.target === target);
    expect(edges, from + " → " + to).toHaveLength(1);
    return edges[0].evidenceIds.map((id) => {
      const fragment = evidence(id);
      if (!fragment) throw new Error("Основание связи отсутствует в снимке: " + id);
      expect(fragment.endLine).toBe(fragment.startLine);
      expect(fragment.lines).toEqual([sources[fragment.path][fragment.startLine - 1]]);
      return fragment.path + ":" + fragment.startLine;
    });
  }

  expect(lines("loads", "web/index.html", "web/boot.js")).toEqual(["web/index.html:2"]);
  expect(lines("imports", "web/boot.js", "web/title.js")).toEqual(["web/boot.js:1"]);
  expect(lines("imports", "src/main.ts", "src/Header.tsx")).toEqual(["src/main.ts:1"]);
  expect(lines("imports", "src/Header.tsx", "src/label.ts")).toEqual(["src/Header.tsx:1"]);
});

it("открывает строки атрибута src в многострочных тегах HTML", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "web/index.html", text: '<script type="module"\n  src="./main.js"></script>\n<script\n  src=\n  "./missing.js"></script>' },
    { name: "web/main.js", text: "export const value = 1;" },
  ]);
  expect(map.edges).toHaveLength(1);
  const [loaded] = map.edges;
  expect(loaded.kind).toBe("loads");
  expect(evidence(loaded.evidenceIds[0])).toMatchObject({
    path: "web/index.html", startLine: 2, endLine: 2, lines: ['  src="./main.js"></script>'],
  });
  expect(map.gaps).toHaveLength(1);
  const [gap] = map.gaps;
  expect(gap.reference).toContain("./missing.js");
  expect(evidence(gap.evidenceIds[0])).toMatchObject({
    path: "web/index.html", startLine: 4, endLine: 5, lines: ["  src=", '  "./missing.js"></script>'],
  });
});

it("открывает основание локальной таблицы стилей и сохраняет пробелы ссылок HTML", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "web/index.html", text: [
      '<link rel="alternate StyleSheet"',
      '      href="./theme.css?version=1">',
      '<script src="./boot.js"></script>',
      '<link rel="stylesheet" href="./missing.css">',
      '<link rel="stylesheet" href="https://example.test/other.css">',
      '<link rel="canonical" href="./boot.js">',
    ].join("\n") },
    { name: "web/base.html", text: '<base href="/unknown/"><link rel="stylesheet" href="./theme.css">' },
    { name: "web/theme.css", text: "body { color: black; }" },
    { name: "web/boot.js", text: "const ready = true;" },
  ]);
  const loads = map.edges.filter(({ source, kind }) => source === "file:web/index.html" && kind === "loads");
  expect(loads.map(({ target }) => target)).toEqual(["file:web/theme.css", "file:web/boot.js"]);
  expect(evidence(loads[0].evidenceIds[0])).toMatchObject({
    path: "web/index.html", startLine: 2, endLine: 2, lines: ['      href="./theme.css?version=1">'],
  });
  expect(map.gaps.filter(({ kind }) => kind === "loads").map(gap => {
    const fragment = evidence(gap.evidenceIds[0]);
    return [fragment?.path, fragment?.startLine, gap.reason];
  })).toEqual([
    ["web/base.html", 1, "Цель не разрешена внутри снимка"],
    ["web/index.html", 4, "Цель не разрешена внутри снимка"],
  ]);
});

it.each([
  ["./assets/..", "web"], ["./assets/%2E%2e?theme=light", "web"], ["./%2e#styles", "web"], ["./assets/.", "web/assets"],
])("разрешает ресурсы HTML после завершающего сегмента в base href %s", async (base, directory) => {
  const path = "web/index.html";
  const baseTag = `<base href="${base}">`;
  const link = '<link rel="stylesheet" href="theme.css">';
  const script = '<script src="main.js"></script>';
  const result = await importTestProject([
    { name: path, text: [baseTag, link, script].join("\n") },
    { name: "theme.css", text: "html { color: red; }" },
    { name: "web/theme.css", text: "html { color: black; }" },
    { name: "web/assets/theme.css", text: "html { color: blue; }" },
    { name: "main.js", text: "const external = 1;" },
    { name: "web/main.js", text: "const local = 1;" },
    { name: "web/assets/main.js", text: "const nested = 1;" },
  ]);
  expect(result.project.map.edges.filter(edge => edge.kind === "loads").map(edge => [
    edge.source, edge.target, edge.evidenceIds.flatMap(id => result.evidence(id)?.lines ?? []),
  ])).toEqual([
    ["file:" + path, `file:${directory}/theme.css`, [link, baseTag]],
    ["file:" + path, `file:${directory}/main.js`, [script, baseTag]],
  ]);
  expect(result.project.map.gaps.filter(gap => gap.kind === "loads")).toEqual([]);
});

it("сохраняет пробел HTML, когда адрес ресурса заканчивается каталожным сегментом", async () => {
  const path = "web/index.html";
  const line = '<link rel="stylesheet" href="./theme.css/%2e">';
  const result = await importTestProject([{ name: path, text: line }, { name: "web/theme.css", text: "html {}" }]);
  expect(result.project.map.edges.filter(edge => edge.kind === "loads")).toEqual([]);
  const gaps = result.project.map.gaps.filter(gap => gap.kind === "loads");
  expect(gaps).toEqual([expect.objectContaining({ source: "file:" + path, reason: "Цель не разрешена внутри снимка" })]);
  expect(result.evidence(gaps[0].evidenceIds[0])?.lines).toEqual([line]);
});

it("использует HTML base после одноимённого элемента SVG", async () => {
  const path = "web/index.html";
  const link = '<link rel="stylesheet" href="theme.css">';
  const result = await importTestProject([
    { name: path, text: ['<svg><base href="svg/"/></svg>', '<base href="html/">', link].join("\n") },
    { name: "web/svg/theme.css", text: "html { color: red; }" },
    { name: "web/html/theme.css", text: "html { color: black; }" },
  ]);
  const loads = result.project.map.edges.filter(edge => edge.kind === "loads");
  expect(loads).toEqual([expect.objectContaining({ source: "file:" + path, target: "file:web/html/theme.css" })]);
  expect(loads[0].evidenceIds.flatMap(id => result.evidence(id)?.lines ?? [])).toEqual([link, '<base href="html/">']);
});

it("оставляет пробелы для отсутствующего и неоднозначного импорта", async () => {
  const entries = [
    { name: "main.ts", text: "import { title } from './missing.js';\nexport function main() { return title(); }" },
    { name: "choice.ts", text: "import { panel } from './panel';\nexport function openPanel() { return panel(); }" },
    { name: "panel.ts", text: "export function panel() { return 1; }" },
    { name: "panel/index.ts", text: "export function panel() { return 2; }" },
    { name: "component.tsx", text: [
      "export function title() { return 'wrong'; }",
      "export function Header(title: () => string) { return <h1>{title()}</h1>; }",
    ].join("\n") },
  ];
  const { project: { map }, evidence } = await importTestProject(entries);
  expect(map.edges).toEqual([]);
  const locations = map.gaps.map((gap) => {
    expect(gap.reason).not.toBe("");
    expect(gap.evidenceIds).toHaveLength(1);
    const fragment = evidence(gap.evidenceIds[0]);
    if (!fragment) throw new Error("Не открывается основание пробела " + gap.reference);
    return [gap.kind, fragment.path, fragment.startLine, ...fragment.lines];
  });
  expect(locations).toEqual(expect.arrayContaining([
    ["imports", "main.ts", 1, "import { title } from './missing.js';"],
    ["imports", "choice.ts", 1, "import { panel } from './panel';"],
  ]));
});

it.each(["", "snapshot/", "outer/repo/", "a/b/c/"])("разрешает Python-импорт из пакета с исходными путями ZIP %s", async (prefix) => {
  const imported = "from app.main import run";
  const { project: { map }, evidence } = await importTestProject([
    { name: prefix + "app/__init__.py", text: "" },
    { name: prefix + "app/__main__.py", text: imported + "\n\n\nrun()" },
    { name: prefix + "app/main.py", text: "def run(): pass" },
  ]);
  const source = "file:" + prefix + "app/__main__.py";
  const edge = map.edges.find((item) => item.kind === "imports" && item.source === source);
  expect(edge?.target).toBe("file:" + prefix + "app/main.py");
  expect(evidence(edge!.evidenceIds[0])).toMatchObject({ path: prefix + "app/__main__.py", startLine: 1, lines: [imported] });
});

it.each(["", "outer/repo/"])("открывает Python-импорт внутри своей ветки в ZIP %s", async (prefix) => {
  const path = prefix + "pkg/core.py";
  const targetFile = prefix + "pkg/decorators.py";
  const importLine = "        from .decorators import help_option";
  const callLine = "        return help_option()";
  const { project: { map }, evidence } = await importTestProject([
    { name: prefix + "pkg/__init__.py", text: "" },
    { name: targetFile, text: "def help_option():\n    return 1" },
    { name: path, text: [
      "from typing import TYPE_CHECKING",
      "def inside(flag):",
      "    if flag:",
      importLine,
      callLine,
      "    return help_option()",
      "def outside():",
      "    return help_option()",
      "if TYPE_CHECKING:",
      "    from .decorators import HelpOption",
      "def unrelated_scope():",
      "    help_option = 0",
    ].join("\n") },
  ]);
  const imported = map.edges.filter(({ kind, target }) => kind === "imports" && target === "file:" + targetFile);
  expect(imported).toHaveLength(2);
  expect(evidence(imported[0].evidenceIds[0])).toMatchObject({ path, startLine: 4, endLine: 4, lines: [importLine] });
  expect(imported[1].condition?.profiles).toEqual(["if TYPE_CHECKING"]);
});

it("связывает from . import с подмодулем при отсутствии атрибута и перехвата имени", async () => {
  const { project: { map }, evidence } = await importTestProject(["clear", "attribute", "dynamic"].flatMap(name => [
    { name: name + "/__init__.py", text: name === "attribute" ? "worker = object()"
      : name === "dynamic" ? "def __getattr__(name): return object()" : "" },
    { name: name + "/main.py", text: "from . import worker\nworker.run()" },
    { name: name + "/worker.py", text: "def run(): pass" },
  ]));
  const imports = map.edges.filter(({ kind }) => kind === "imports");
  expect(imports).toHaveLength(1);
  expect(imports[0]).toMatchObject({ source: "file:clear/main.py", target: "file:clear/worker.py" });
  expect(evidence(imports[0].evidenceIds[0])).toMatchObject({ startLine: 1, endLine: 1, lines: ["from . import worker"] });
  expect(map.gaps.filter(({ kind }) => kind === "imports").map(({ source, reason }) => [source, reason])).toEqual([
    ["file:attribute/main.py", "Атрибут пакета Python может перекрывать подмодуль"],
    ["file:dynamic/main.py", "Атрибут пакета Python может перекрывать подмодуль"],
  ]);
});

it("разрешает первый относительный импорт подмодуля из __init__ и учитывает прежний атрибут", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "plain/__init__.py", text: "from . import sub" },
    { name: "plain/sub.py", text: "value = 1" },
    { name: "wrapped/collision/__init__.py", text: "sub = 1\nfrom . import sub" },
    { name: "wrapped/collision/sub.py", text: "value = 2" },
  ]);
  const imports = map.edges.filter(({ kind }) => kind === "imports");
  expect(imports).toHaveLength(1);
  expect(imports[0]).toMatchObject({ source: "file:plain/__init__.py", target: "file:plain/sub.py" });
  expect(evidence(imports[0].evidenceIds[0])).toMatchObject({ startLine: 1, endLine: 1, lines: ["from . import sub"] });
  expect(map.gaps.filter(({ kind }) => kind === "imports")).toEqual([expect.objectContaining({
    source: "file:wrapped/collision/__init__.py", reason: "Атрибут пакета Python может перекрывать подмодуль",
  })]);
});

it.each(["", "snapshot/", "outer/repo/", "a/b/c/"])("не разрешает неоднозначный модуль и выход из Python-пакета в ZIP %s", async (prefix) => {
  const { project: { map } } = await importTestProject([
    { name: prefix + "app/__init__.py", text: "" },
    { name: prefix + "app/entry.py", text: "from ..outside import run\nfrom app.amb import pick" },
    { name: prefix + "outside.py", text: "def run(): pass" },
    { name: prefix + "app/amb.py", text: "def pick(): pass" },
    { name: prefix + "app/amb/__init__.py", text: "def pick(): pass" },
  ]);
  expect(map.edges).toEqual([]);
  expect(map.gaps.filter((item) => item.kind === "imports")).toHaveLength(2);
});

it("разрешает межпакетные Python-импорты и маркер pyproject.toml внутри вложенных папок-обёрток", async () => {
  const { project: { map } } = await importTestProject([
    { name: "outer/repo/.git/refs/tags/", mode: 0o040755 },
    { name: "outer/repo/bot/__init__.py", text: "" },
    { name: "outer/repo/bot/handlers/__init__.py", text: "from bot.handlers.news_digest import digest\nfrom core.rewriter import Rewriter\n" },
    { name: "outer/repo/bot/handlers/news_digest.py", text: "def digest(): pass\n" },
    { name: "outer/repo/core/__init__.py", text: "" },
    { name: "outer/repo/core/rewriter.py", text: "class Rewriter:\n    pass\n" },
  ]);
  const imports = map.edges.filter((edge) => edge.kind === "imports" && edge.source === "file:outer/repo/bot/handlers/__init__.py");
  expect(imports.map((edge) => edge.target).sort()).toEqual([
    "file:outer/repo/bot/handlers/news_digest.py",
    "file:outer/repo/core/rewriter.py",
  ]);
  expect(map.gaps.filter((gap) => gap.kind === "imports")).toEqual([]);

  const marked = await importTestProject([
    { name: "a/b/c/pyproject.toml", text: '[project]\nname = "demo"\n' },
    { name: "a/b/c/main.py", text: "from worker import run\nimport c.worker\nrun()\n" },
    { name: "a/b/c/worker.py", text: "def run(): pass\n" },
  ]);
  expect(marked.project.map.edges.filter((edge) => edge.kind === "imports").map((edge) => edge.target))
    .toEqual(["file:a/b/c/worker.py"]);
  expect(marked.project.map.externals?.map(({ reference }) => reference)).toEqual(["c.worker"]);
});

it("сохраняет абсолютное имя namespace-пакета и не выбирает между корнями при коллизии", async () => {
  const { project: { map } } = await importTestProject([
    { name: "team/service/__init__.py", text: "" },
    { name: "team/service/worker.py", text: "def run(): pass" },
    { name: "team/common.py", text: "" }, { name: "team/team/common.py", text: "" },
    { name: "team/service/entry.py", text: "from team.service.worker import run\nimport team.common" },
  ]);
  const imports = map.edges.filter((edge) => edge.kind === "imports");
  expect(imports.map((edge) => edge.target)).toEqual(["file:team/service/worker.py"]);
  expect(map.gaps.filter((gap) => gap.kind === "imports").map((gap) => gap.reference)).toEqual(["Импортирует team.common"]);

  const nested = await importTestProject([
    { name: "outer/team/service/__init__.py", text: "" },
    { name: "outer/team/service/worker.py", text: "def run(): pass" },
    { name: "outer/team/common.py", text: "" }, { name: "outer/team/team/common.py", text: "" },
    { name: "outer/team/service/entry.py", text: "from service.worker import run\nfrom team.service.worker import run as run_ns\nimport team.common" },
  ]);
  expect(nested.project.map.edges.filter((edge) => edge.kind === "imports").map((edge) => edge.target))
    .toEqual(["file:outer/team/service/worker.py", "file:outer/team/service/worker.py"]);
  expect(nested.project.map.gaps.filter((gap) => gap.kind === "imports").map((gap) => gap.reference))
    .toEqual(["Импортирует team.common"]);
});

it("разбирает import-типы с аргументами типов и составные import-типы в TypeScript и TSX", async () => {
  const { project: { map } } = await importTestProject([
    { name: "dist/logger/pino.d.ts", text: 'export declare const logger: import("pino").Logger<never, boolean>;\n' },
    { name: "dist/server.d.ts", text: [
      "import type { Bot } from './bot.js';",
      'export declare const list: import("pkg").Item<string>[];',
      'export declare const maybe: import("pino").Logger<never, boolean> | undefined;',
      'export type Keys = keyof import("pkg").Item;',
      'export declare function buildApp(bot: Bot): Promise<import("http").Server<typeof import("http").IncomingMessage, typeof import("http").ServerResponse>>;',
    ].join("\n") },
    { name: "dist/bot.js", text: "export class Bot {}\n" },
    { name: "web/App.tsx", text: [
      "import { label } from './label.js';",
      'export function App(props: { log: import("pino").Logger<never, boolean>; items?: import("pkg").Item<string>[] }) {',
      "  return <span>{label(props.log)}</span>;",
      "}",
    ].join("\n") },
    { name: "web/label.ts", text: "export function label(value: unknown) { return String(value); }\n" },
  ]);
  expect(map.coverage.every(({ status }) => status === "analyzed")).toBe(true);
  const imports = map.edges.filter((edge) => edge.kind === "imports");
  expect(imports).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: "file:dist/server.d.ts", target: "file:dist/bot.js" }),
    expect.objectContaining({ source: "file:web/App.tsx", target: "file:web/label.ts" }),
  ]));
});
