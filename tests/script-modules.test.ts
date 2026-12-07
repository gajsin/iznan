import { expect, it } from "vitest";
import { importTestProject } from "./fixtures/import-project.js";

it.each([
  { directory: "jsonc", config: [
    "{", '  // 😀😀😀😀😀😀😀😀😀😀 "paths": { "react": ["./fake"], },', '  "compilerOptions": {',
    '    "paths": { "@/*": [ /* "mapping": */ "./src/*", ], },', "  },", "}",
  ].join("\r\n"), evidenceLine: 4 },
  { directory: "inherited", config: '{"extends":"shared-tsconfig","compilerOptions":{"paths":{"@/*":["./src/*"]}}}', evidenceLine: 1 },
])("отделяет пакеты от собственных путей tsconfig ($directory)", async ({ directory, config, evidenceLine }) => {
  const { project: { map }, evidence } = await importTestProject([
    { name: directory + "/tsconfig.json", text: config },
    { name: directory + "/index.ts", text: 'import "react";\nimport "zod";\nimport "node:fs";\nimport "@scope/pkg";\nimport "@/local";' },
    { name: directory + "/src/local.ts", text: "export const local = 1;" },
  ]);
  expect.soft(map.externals?.map(({ reference }) => reference)).toEqual(["react", "zod", "node:fs", "@scope/pkg"]);
  expect.soft(map.gaps).toEqual([]);
  expect.soft(map.edges.map(({ target }) => target)).toEqual(["file:" + directory + "/src/local.ts"]);
  expect(map.edges[0]?.evidenceIds.map(id => evidence(id)) ?? []).toContainEqual(expect.objectContaining({
    path: directory + "/tsconfig.json", startLine: evidenceLine, endLine: evidenceLine,
  }));
});

it("наследует локальный tsconfig с доказательствами для каждой использованной опции", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "repo/cli/tsconfig.json", text: '{\n  "extends": "../configs/base"\n}' },
    { name: "repo/configs/base.json", text: [
      "{", '  "extends": "./runtime.json",', '  "compilerOptions": {',
      '    "baseUrl": "../cli",', '    "paths": { "~/*": ["./src/*"] },', "  },", "}",
    ].join("\n") },
    { name: "repo/configs/runtime.json", text: [
      "{", "  // Опции для разных каталогов снимка.", '  "compilerOptions": {',
      '    "moduleResolution": "bundler",', '    "moduleSuffixes": [".browser", ""],',
      '    "rootDirs": ["../cli/src", "../generated"],', "  },", "}",
    ].join("\n") },
    { name: "repo/cli/src/index.ts", text: 'import "~/consts.js";\nimport "~/helpers";\nimport "./route";' },
    { name: "repo/cli/src/consts.ts", text: "export const env = 'default';" },
    { name: "repo/cli/src/consts.browser.ts", text: "export const env = 'browser';" },
    { name: "repo/cli/src/helpers/index.ts", text: "export const help = 1;" },
    { name: "repo/generated/route.ts", text: "export const route = true;" },
  ]);
  expect(map.gaps).toEqual([]);
  expect(map.edges.map(({ target }) => target)).toEqual([
    "file:repo/cli/src/consts.browser.ts", "file:repo/cli/src/helpers/index.ts", "file:repo/generated/route.ts",
  ]);
  const locations = (edge: typeof map.edges[number]) => edge.evidenceIds.map(id => {
    const item = evidence(id);
    return [item?.path, item?.startLine];
  });
  expect(locations(map.edges[0])).toEqual([
    ["repo/cli/src/index.ts", 1], ["repo/configs/base.json", 5], ["repo/configs/base.json", 4],
    ["repo/configs/runtime.json", 4], ["repo/configs/runtime.json", 5],
  ]);
  expect(locations(map.edges[2])).toContainEqual(["repo/configs/runtime.json", 6]);
});

it.each([
  { module: "Node16", moduleResolution: "nodenext" },
  { module: "NodeNext", moduleResolution: "node16" },
  { module: "Node16", moduleResolution: undefined },
  { module: "NodeNext", moduleResolution: undefined },
])("наследует режим Node из tsconfig ($module, $moduleResolution) без поиска по каталогам", async (compilerOptions) => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "tsconfig.json", text: JSON.stringify({ compilerOptions }, null, 2) },
    { name: "cli/tsconfig.json", text: JSON.stringify({
      extends: "../tsconfig.json", compilerOptions: { baseUrl: "./", paths: { "~/*": ["./src/*"] } },
    }, null, 2) },
    { name: "cli/package.json", text: '{"type":"module"}' },
    { name: "cli/src/entry.ts", text: [
      'import "~/consts.js";', 'import "~/consts";', 'import "~/worker.cjs";',
      'import "~/reader.mjs";', 'import "~/helpers";',
    ].join("\n") },
    { name: "cli/src/entry.cts", text: 'import "~/consts";\nimport "~/helpers";' },
    { name: "cli/src/cjs/package.json", text: '{\n  "type": "commonjs"\n}' },
    { name: "cli/src/cjs/entry.ts", text: 'import "~/consts";' },
    { name: "cli/src/consts.ts", text: "export const value = 1;" },
    { name: "cli/src/worker.cts", text: "export const worker = 1;" },
    { name: "cli/src/reader.mts", text: "export const reader = 1;" },
    { name: "cli/src/helpers/index.ts", text: "export const helper = 1;" },
  ]);
  expect(map.edges.map(({ source, target }) => [source, target])).toEqual([
    ["file:cli/src/cjs/entry.ts", "file:cli/src/consts.ts"],
    ["file:cli/src/entry.cts", "file:cli/src/consts.ts"],
    ["file:cli/src/entry.ts", "file:cli/src/consts.ts"],
    ["file:cli/src/entry.ts", "file:cli/src/worker.cts"],
    ["file:cli/src/entry.ts", "file:cli/src/reader.mts"],
  ]);
  expect(map.edges[2].evidenceIds.map(evidence)).toContainEqual(expect.objectContaining({
    path: "tsconfig.json", startLine: compilerOptions.moduleResolution ? 4 : 3,
  }));
  expect(map.edges[0].evidenceIds.map(evidence)).toContainEqual(expect.objectContaining({
    path: "cli/src/cjs/package.json", startLine: 2,
  }));
  expect(map.gaps.map(({ source, reference }) => [source, reference])).toEqual([
    ["file:cli/src/entry.cts", "Импортирует ~/helpers"],
    ["file:cli/src/entry.ts", "Импортирует ~/consts"],
    ["file:cli/src/entry.ts", "Импортирует ~/helpers"],
  ]);
});

it("применяет эффективный baseUrl и заменяет родительский paths целиком", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "repo/options/base.json", text: [
      "{", '  "compilerOptions": {', '    "baseUrl": ".",',
      '    "paths": { "@code/*": ["./lib/*"], "@old/*": ["./lib/*"] }', "  }", "}",
    ].join("\n") },
    { name: "repo/own-base/tsconfig.json", text: [
      "{", '  "extends": "../options/base.json",', '  "compilerOptions": { "baseUrl": "." }', "}",
    ].join("\n") },
    { name: "repo/own-paths/tsconfig.json", text: [
      "{", '  "extends": "../options/base.json",', '  "compilerOptions": { "paths": { "@code/*": ["./local/*"] } }', "}",
    ].join("\n") },
    { name: "repo/own-base/index.ts", text: 'import "@code/lib";' },
    { name: "repo/own-base/lib/lib.ts", text: "export const lib = 1;" },
    { name: "repo/own-paths/index.ts", text: 'import "@code/lib";\nimport "@old/lib";' },
    { name: "repo/options/lib/lib.ts", text: "export const lib = 2;" },
    { name: "repo/options/local/lib.ts", text: "export const lib = 3;" },
  ]);
  expect(map.gaps).toEqual([]);
  expect(map.externals?.map(({ reference }) => reference)).toEqual(["@old/lib"]);
  expect(map.edges.map(({ target }) => target)).toEqual(["file:repo/own-base/lib/lib.ts", "file:repo/options/local/lib.ts"]);
  expect(map.edges[0].evidenceIds.slice(1).map(id => {
    const item = evidence(id);
    return [item?.path, item?.startLine];
  })).toEqual([["repo/options/base.json", 4], ["repo/own-base/tsconfig.json", 3]]);
});

it.each([true, false])("использует свои алиасы при внешнем пресете, режим каталога задан: %s", async (explicit) => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "repo/apps/web/tsconfig.json", text: [
      "{", '  "extends": "@repo/typescript-config/nextjs.json",', '  "compilerOptions": {',
      '    "baseUrl": ".",', '    "paths": { "@repo/*": ["../../packages/*"] }' + (explicit ? "," : ""),
      ...(explicit ? ['    "moduleResolution": "bundler"'] : []), "  }", "}",
    ].join("\n") },
    { name: "repo/apps/web/page.tsx", text: 'import "@repo/ui/Button";\nimport "@repo/database";\nimport "@external/pkg";\nimport "~/missing";' },
    { name: "repo/packages/ui/Button.tsx", text: "export function Button() { return <button />; }" },
    { name: "repo/packages/database/index.ts", text: "export const database = {};" },
  ]);
  expect(map.edges.map(({ target }) => target)).toEqual([
    "file:repo/packages/ui/Button.tsx", ...(explicit ? ["file:repo/packages/database/index.ts"] : []),
  ]);
  expect(map.externals?.map(({ reference }) => reference)).toEqual(["@external/pkg"]);
  expect(map.gaps.map(({ evidenceIds }) => evidence(evidenceIds[0])?.startLine)).toEqual(explicit ? [4] : [2, 4]);
  expect(map.edges[0].evidenceIds.slice(1).map(id => evidence(id)?.startLine)).toEqual(explicit ? [5, 4, 6] : [5, 4]);
});

it("поддерживает массив extends TypeScript 5.0 с приоритетом справа налево и внешними пресетами", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "web/apps/site/tsconfig.json", text: JSON.stringify({
      extends: ["@repo/typescript-config/nextjs.json", "@repo/cms/typescript-config.json"],
      compilerOptions: { baseUrl: ".", paths: { "@/*": ["./*"], "@repo/*": ["../../packages/*"] } },
    }, null, 2) },
    { name: "web/apps/site/cta.tsx", text: 'import { Button } from "@repo/ui/button";\nimport "react";' },
    { name: "web/packages/ui/button.tsx", text: "export function Button() { return null; }" },
    { name: "order/first.json", text: '{"compilerOptions":{"paths":{"@/*":["./from-first/*"]}}}' },
    { name: "order/second.json", text: '{"compilerOptions":{"paths":{"@/*":["./from-second/*"]}}}' },
    { name: "order/tsconfig.json", text: '{"extends":["./first.json","./second.json"]}' },
    { name: "order/index.ts", text: 'import "@/item";' },
    { name: "order/from-first/item.ts", text: "export const v = 1;" },
    { name: "order/from-second/item.ts", text: "export const v = 2;" },
    { name: "invalid/tsconfig.json", text: '{"extends":["@ok/pkg","bad path"],"compilerOptions":{"paths":{"@/*":["./*"]}}}' },
    { name: "invalid/index.ts", text: 'import "@/item";' },
    { name: "invalid/item.ts", text: "export const v = 3;" },
  ]);
  expect(map.edges.map(({ source, target }) => [source, target])).toEqual([
    ["file:order/index.ts", "file:order/from-second/item.ts"],
    ["file:web/apps/site/cta.tsx", "file:web/packages/ui/button.tsx"],
  ]);
  expect(map.externals?.map(({ reference }) => reference)).toEqual(["react"]);
  expect(map.gaps.map(({ source, reason, evidenceIds }) => [source, reason, evidence(evidenceIds[0])?.startLine])).toEqual([
    ["file:invalid/index.ts", "Конфигурация TypeScript не установлена однозначно", 1],
  ]);
});

it("ограничивает локальные extends восемью переходами и обнаруживает цикл", async () => {
  const chain = (directory: string, depth: number) => [
    { name: directory + "/index.ts", text: 'import "@/local";' },
    { name: directory + "/local.ts", text: "export const local = 1;" },
    ...Array.from({ length: depth + 1 }, (_, step) => ({
      name: directory + "/" + (step === 0 ? "tsconfig.json" : `config-${step}.json`),
      text: step === depth ? '{"compilerOptions":{"paths":{"@/*":["./*"]}}}'
        : JSON.stringify({ extends: `./config-${step + 1}` }),
    })),
  ];
  const { project: { map } } = await importTestProject([
    ...chain("within", 8), ...chain("over", 9),
    { name: "cycle/tsconfig.json", text: '{"extends":"./other.json","compilerOptions":{"paths":{"@/*":["./*"]}}}' },
    { name: "cycle/other.json", text: '{"extends":"./tsconfig"}' },
    { name: "cycle/index.ts", text: 'import "@/local";' },
    { name: "cycle/local.ts", text: "export const local = 1;" },
    { name: "external/tsconfig.json", text: '{"extends":"config-preset"}' },
    { name: "external/index.ts", text: 'import "external-package";\nimport "@/local";' },
  ]);
  expect(map.edges.map(({ target }) => target)).toEqual(["file:within/local.ts"]);
  expect(map.externals?.map(({ reference }) => reference)).toEqual(["external-package"]);
  expect(map.gaps.map(({ source, reason }) => [source, reason])).toEqual(
    ["cycle", "external", "over"].map(dir => ["file:" + dir + "/index.ts", "Конфигурация TypeScript не установлена однозначно"]),
  );
});

it("не включает обычный суффикс, если унаследованный moduleSuffixes явно пуст", async () => {
  const { project: { map } } = await importTestProject([
    { name: "tsconfig.json", text: '{"extends":"./base","compilerOptions":{"paths":{"@/*":["./*"]}}}' },
    { name: "base.json", text: '{"compilerOptions":{"moduleSuffixes":[]}}' },
    { name: "entry.ts", text: 'import "@/helper";\nimport "./helper";' },
    { name: "helper.ts", text: "export const helper = 1;" },
  ]);
  expect(map.edges).toEqual([]);
  expect(map.gaps.map(gap => gap.reference)).toEqual(["Импортирует @/helper", "Импортирует ./helper"]);
});

it("связывает TSX с бинарным ассетом и сохраняет пробелы для бинарного кода и секрета", async () => {
  const binary = Buffer.from([0xff, 0x00, 0x89, 0x41]);
  const { project: { map }, evidence } = await importTestProject([
    { name: "page.tsx", text: 'import "./logo.png";\nimport "./raw.h";\nimport "./.env";' },
    { name: "logo.png", bytes: binary },
    { name: "raw.h", bytes: binary },
    { name: ".env", text: "TEST_TOKEN=hidden" },
  ]);
  expect(map.edges.map(({ target, evidenceIds }) => [target, evidence(evidenceIds[0])?.startLine])).toEqual([["file:logo.png", 1]]);
  expect(map.gaps.map(({ reason, evidenceIds }) => [reason, evidence(evidenceIds[0])?.startLine])).toEqual([
    ["Файл не является читаемым UTF-8", 2], ["Вероятный файл секретов", 3],
  ]);
});

it("требует подтверждённый режим CommonJS для .js без ESM-синтаксиса", async () => {
  const { project: { map } } = await importTestProject([
    { name: "app.cjs", text: 'require("./lib");' },
    { name: "app.js", text: 'require("./lib");' },
    { name: "lib.js", text: "module.exports = 1;" },
  ]);
  expect(map.edges.map(({ source, target }) => [source, target])).toEqual([["file:app.cjs", "file:lib.js"]]);
});

it("открывает буквальный CommonJS require по порядку Node и сохраняет строки аргумента", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "app/package.json", text: '{"type":"commonjs"}' },
    { name: "app/index.js", text: [
      "const worker = require(",
      '  "./worker"',
      ");",
      "const feature = require('./feature');",
      "require('external-package');",
      "require(worker);",
      "require('./missing');",
      "require('./worker', worker);",
    ].join("\n") },
    { name: "app/worker.js", text: "module.exports = 1;" },
    { name: "app/worker.json", text: "{}" },
    { name: "app/worker/index.js", text: "module.exports = 2;" },
    { name: "app/feature/package.json", text: '{\n  "main": "./lib/main"\n}' },
    { name: "app/feature/lib/main.js", text: "module.exports = 3;" },
    { name: "app/feature/index.js", text: "module.exports = 4;" },
  ]);
  const links = map.edges.filter(({ source, kind }) => source === "file:app/index.js" && kind === "imports");
  expect(links.map(({ target }) => target)).toEqual(["file:app/worker.js", "file:app/feature/lib/main.js"]);
  expect(links[0].condition).toEqual({ scope: "JavaScript · окружение модуля", profiles: ["CommonJS"] });
  expect(links[0].evidenceIds.map(id => evidence(id))).toEqual([
    expect.objectContaining({ path: "app/index.js", startLine: 2, endLine: 2, lines: ['  "./worker"'] }),
    expect.objectContaining({ path: "app/package.json", startLine: 1, endLine: 1, lines: ['{"type":"commonjs"}'] }),
  ]);
  expect(links[1].evidenceIds.map(id => evidence(id))).toContainEqual(expect.objectContaining({
    path: "app/feature/package.json", startLine: 2, endLine: 2, lines: ['  "main": "./lib/main"'],
  }));
  expect(map.externals).toEqual([expect.objectContaining({ source: "file:app/index.js", reference: "external-package" })]);
  expect(map.gaps.map(gap => [gap.kind, evidence(gap.evidenceIds[0])?.startLine])).toEqual([
    ["imports", 6], ["imports", 7], ["imports", 8],
  ]);
});

it("использует ближайший package.json и держит CommonJS отдельно от ESM и затенённых имён", async () => {
  const { project: { map } } = await importTestProject([
    { name: "repo/package.json", text: '{"name":"example"}' },
    { name: "repo/index.js", text: "module.exports = require('./target');" },
    { name: "repo/target.js", text: "const target = 42;" },
    { name: "repo/inner/package.json", text: '{"type":"module"}' },
    { name: "repo/inner/esm.js", text: "require('../target');" },
    { name: "repo/inner/explicit.cjs", text: "require('../target');" },
    { name: "repo/import-meta.js", text: "console.log(import.meta.url);\nrequire('./target');" },
    { name: "repo/await.js", text: "await 0;\nrequire('./target');" },
    { name: "repo/redeclare-wrapper.js", text: "let exports = {};\nrequire('./target');" },
    { name: "repo/shadow.js", text: "function run(require) { require('./target'); }" },
    { name: "repo/arrow.js", text: "const run = require => require('./target');" },
    { name: "repo/optional.cjs", text: "require?.('./target');" },
    { name: "repo/directory.cjs", text: "require('./unknown');" },
    { name: "repo/unknown/package.json", text: '{"main": "unclear" ' },
    { name: "repo/unknown/index.js", text: "module.exports = 4;" },
  ]);
  expect(map.edges.filter(({ kind }) => kind === "imports").map(({ source, target }) => [source, target])).toEqual([
    ["file:repo/index.js", "file:repo/target.js"],
    ["file:repo/inner/explicit.cjs", "file:repo/target.js"],
  ]);
  expect(map.gaps).toHaveLength(1);
  expect(map.gaps).toContainEqual(expect.objectContaining({
    source: "file:repo/directory.cjs", kind: "imports", reason: "Не установлен вход каталога CommonJS",
  }));
});

it("разрешает конечные компоненты точки как каталог CommonJS", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "lib.js", text: "module.exports = 'file';" },
    { name: "lib/index.js", text: "module.exports = 'directory';" },
    { name: "lib/boot.cjs", text: "require('./.');\nrequire('./nested/..');\nrequire('./');\nrequire('.');" },
    { name: "lib/nested/boot.cjs", text: "require('..');" },
  ]);
  const edges = map.edges.filter(({ kind }) => kind === "imports");
  expect(edges.map(({ source, target, evidenceIds }) => [source, target, evidence(evidenceIds[0])?.lines[0]])).toEqual([
    ["file:lib/boot.cjs", "file:lib/index.js", "require('./.');"],
    ["file:lib/boot.cjs", "file:lib/index.js", "require('./nested/..');"],
    ["file:lib/boot.cjs", "file:lib/index.js", "require('./');"],
    ["file:lib/boot.cjs", "file:lib/index.js", "require('.');"],
    ["file:lib/nested/boot.cjs", "file:lib/index.js", "require('..');"],
  ]);
});

it("не создаёт зависимости из require с неподтверждённой привязкой", async () => {
  const { project: { map } } = await importTestProject([
    { name: "worker.js", text: "module.exports = 1;" },
    { name: "local.cjs", text: [
      "const worker = require('./worker');",
      "function run(require) { require = () => null; return require('./worker'); }",
      "const render = require => require('./worker');",
      "{ const require = () => null; require('./worker'); }",
      "function varShadow() { require('./worker'); { var require; } }",
      "try {} catch ({ require }) { require('./worker'); }",
      "function sibling() { return require('./worker'); }",
      "const { require: loader } = worker;",
      "function unicode(r\\u0065quire) { return require('./worker'); }",
    ].join("\n") },
    { name: "changed.cjs", text: [
      "function change() { ({ load: require } = globalThis); }",
      "change();",
      "require('./worker');",
    ].join("\n") },
    { name: "strict.cjs", text: [
      "'use strict';",
      "{ function require() {} require('./worker'); }",
      "require('./worker');",
    ].join("\n") },
  ]);
  expect(map.edges).toEqual([]);
  expect(map.gaps).toEqual([]);
});

it("различает поиск paths в Classic, Node и Bundler", async () => {
  const paths = { "@worker": ["./worker"], "@direct": ["./direct"], "@missing": ["./missing"] };
  const variants = {
    impliedClassic: { module: "esnext" },
    targetClassic: { target: "es2020" },
    explicitClassic: { moduleResolution: "classic" },
    bundler: { moduleResolution: "bundler", module: "esnext" },
    impliedNode: { module: "commonjs" },
  };
  const { project: { map }, evidence } = await importTestProject(Object.entries(variants).flatMap(([directory, options]) => [
    { name: directory + "/tsconfig.json", text: JSON.stringify({ compilerOptions: { ...options, paths } }) },
    { name: directory + "/worker/index.ts", text: "export const work = 1;" },
    { name: directory + "/direct.ts", text: "export const direct = 1;" },
    { name: directory + "/entry.ts", text: "import '@worker';\nimport '@direct';\nimport '@missing';" },
  ]));
  for (const directory of Object.keys(variants)) {
    const file = "file:" + directory + "/entry.ts";
    const classic = directory.endsWith("Classic");
    const edges = map.edges.filter(edge => edge.kind === "imports" && edge.source === file);
    expect(edges.map(({ target }) => target)).toEqual([
      ...(classic ? [] : ["file:" + directory + "/worker/index.ts"]),
      "file:" + directory + "/direct.ts",
    ]);
    expect(map.gaps.filter(gap => gap.kind === "imports" && gap.source === file).map(gap => [
      evidence(gap.evidenceIds[0])?.startLine,
      evidence(gap.evidenceIds[1])?.path,
      gap.reason,
    ])).toEqual([
      ...(classic ? [[1, directory + "/tsconfig.json", "Цель не разрешена внутри снимка"]] : []),
      [3, directory + "/tsconfig.json", "Цель не разрешена внутри снимка"],
    ]);
  }
});

it("сохраняет местоположение реэкспорта TypeScript и помечает типовые варианты", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "src/worker.ts", text: "export type T = number; export const value = 1;" },
    { name: "src/index.ts", text: [
      "import { value } from './worker.js';",
      "export { type T, value } from './worker.js';",
      "export type { T } from './worker.js';",
      "export { type T as WorkerType } from './worker.js';",
      "export * from './worker.js';",
    ].join("\n") },
  ]);
  const links = map.edges.filter(({ source, kind }) => source === "file:src/index.ts" && kind === "imports");
  expect(links.map(({ target, evidenceIds }) => [target, evidence(evidenceIds[0])?.startLine])).toEqual([
    ["file:src/worker.ts", 1], ["file:src/worker.ts", 2], ["file:src/worker.ts", 3],
    ["file:src/worker.ts", 4], ["file:src/worker.ts", 5],
  ]);
  expect(links.map(({ label }) => label)).toEqual([
    "Импортирует ./worker.js", "Реэкспортирует ./worker.js", "Реэкспортирует типы ./worker.js",
    "Реэкспортирует типы ./worker.js", "Реэкспортирует ./worker.js",
  ]);
  expect(evidence(links[1].evidenceIds[0])?.lines).toEqual(["export { type T, value } from './worker.js';"]);
});

it("подтверждает локальный paths в TSX по ближайшему tsconfig", async () => {
  const page = [
    "import { Header as PageHeader } from '@/features/Header';",
    "export function Page() {",
    "  return <PageHeader />;",
    "}",
    "export function createHeader() { return PageHeader(); }",
  ].join("\n");
  const { project: { map }, evidence } = await importTestProject([
    { name: "repo/tsconfig.json", text: '{"compilerOptions":{"paths":{"@/*":["./shared/*"]}}}' },
    { name: "repo/shared/features/Header.tsx", text: "export function Header() { return <h1>Root</h1>; }" },
    { name: "repo/web/tsconfig.json", text: [
      "{",
      '  "compilerOptions": {',
      '    "paths": {',
      '      "@/features/*": ["./local/*"],',
      '      "@/*": ["./other/*"]',
      "    }",
      "  }",
      "}",
    ].join("\n") },
    { name: "repo/web/local/Header.tsx", text: "export function Header() { return <h1>Local</h1>; }" },
    { name: "repo/web/other/features/Header.tsx", text: "export function Header() { return <h1>Other</h1>; }" },
    { name: "repo/web/page.tsx", text: page },
    { name: "repo/web/shadow.tsx", text: "import { Header } from '@/features/Header';\nconst render = (Header: any) => <Header />;" },
    { name: "repo/web/shadow-arrow.tsx", text: "import { Header } from '@/features/Header';\nconst render = Header => <Header />;" },
    { name: "repo/web/sibling.tsx", text: [
      "import { Header } from '@/features/Header';",
      "function render() { return <Header />; }",
      "function shadow(Header: any) { return <Header />; }",
    ].join("\n") },
    { name: "repo/web/namespace.tsx", text: [
      "import { Header } from '@/features/Header';",
      "namespace UI {",
      "  namespace Internal { export function Header() { return <i />; } }",
      "  import Header = Internal.Header;",
      "  export function Local() { return <Header />; }",
      "}",
      "export function Page() { return <Header />; }",
    ].join("\n") },
    { name: "repo/package/page.tsx", text: page },
    { name: "repo/broken/tsconfig.json", text: '{"extends":"external","compilerOptions":{"paths":{"@/*":["./shared/*"]}}}' },
    { name: "repo/broken/shared/features/Header.tsx", text: "export function Header() { return <h1>Broken</h1>; }" },
    { name: "repo/broken/page.tsx", text: page },
    { name: "repo/ambiguous/tsconfig.json", text: '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}' },
    { name: "repo/ambiguous/src/features/Header.ts", text: "export const Header = 1;" },
    { name: "repo/ambiguous/src/features/Header.tsx", text: "export function Header() { return <h1>Ambiguous</h1>; }" },
    { name: "repo/ambiguous/page.tsx", text: page },
  ]);
  const forFile = (name: string) => map.edges.filter(edge => edge.kind === "imports" && edge.source === "file:repo/" + name);
  expect(forFile("web/page.tsx").map(({ target }) => target)).toEqual(["file:repo/web/local/Header.tsx"]);
  expect(forFile("web/page.tsx")[0].evidenceIds.map(id => evidence(id))).toEqual([
    expect.objectContaining({ path: "repo/web/page.tsx", startLine: 1, endLine: 1, lines: [page.split("\n")[0]] }),
    expect.objectContaining({ path: "repo/web/tsconfig.json", startLine: 3, endLine: 4 }),
  ]);
  expect(forFile("package/page.tsx").map(({ target }) => target)).toEqual(["file:repo/shared/features/Header.tsx"]);
  for (const path of ["web/shadow.tsx", "web/shadow-arrow.tsx"]) {
    expect(forFile(path).map(({ target }) => target)).toEqual(["file:repo/web/local/Header.tsx"]);
    expect(forFile(path)[0].evidenceIds.map(id => evidence(id)?.startLine)).toEqual([1, 3]);
  }
  const sibling = forFile("web/sibling.tsx");
  expect(sibling.map(({ target }) => target)).toEqual(["file:repo/web/local/Header.tsx"]);
  expect(sibling[0].evidenceIds.map(id => evidence(id))).toEqual([
    expect.objectContaining({ path: "repo/web/sibling.tsx", startLine: 1 }),
    expect.objectContaining({ path: "repo/web/tsconfig.json", startLine: 3, endLine: 4 }),
  ]);
  const namespace = forFile("web/namespace.tsx");
  expect(namespace.map(({ target }) => target)).toEqual(["file:repo/web/local/Header.tsx"]);
  expect(namespace[0].evidenceIds.map(id => evidence(id)?.startLine)).toEqual([1, 3]);
  expect(forFile("broken/page.tsx").map(({ target }) => target)).toEqual(["file:repo/broken/shared/features/Header.tsx"]);
  for (const [path, reason] of [
    ["ambiguous", "В снимке несколько возможных файлов для paths TypeScript"],
  ]) {
    expect(forFile(path + "/page.tsx")).toEqual([]);
    expect(map.gaps).toContainEqual(expect.objectContaining({ source: "file:repo/" + path + "/page.tsx", kind: "imports", reason }));
  }
});
