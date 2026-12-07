import { expect, it } from "vitest";
import { formatProjectMarkdown } from "../src/domain/export-markdown.js";
import { importTestProject } from "./fixtures/import-project.js";

it("оставляет имена копируемыми и показывает цель объявления и пропущенные файлы", async () => {
  const { project } = await importTestProject([
    { name: "src/my_service/query.sql", text: "CREATE TABLE my_table (id INTEGER);\nSELECT * FROM my_table;" },
    { name: "src/my_service/test_query.py", text: "def build_static_map(): pass" },
    { name: "broken.py", text: "def missing(" },
    { name: "opaque.bin", bytes: Buffer.from([0xff]) },
  ]);
  const md = formatProjectMarkdown(project);
  expect.soft(md).toContain("- `src/my_service/test_query.py` — `build_static_map` (L1)");
  expect.soft(md).toContain("- `src/my_service/query.sql:2` → `src/my_service/query.sql` · `my_table` (reads)");
  expect.soft(md).toContain("- `broken.py` — Грамматика не разобрала код со строки 1.");
  expect.soft(md).toContain("- `opaque.bin` — Файл не является читаемым UTF-8");
});

it("форматирует сохранённую карту с физическими строками и детерминированным порядком", async () => {
  const { project } = await importTestProject([
    { name: "web/index.html", text: '<!doctype html>\n<script src="./main.js"></script>' },
    { name: "web/main.js", text: 'import "./helper.js";\nimport "react";\nimport "./missing.js";\nimport "react";' },
    { name: "web/helper.js", text: 'import "react";\nexport function render() {\n  return 1;\n}' },
    { name: "notes.txt", text: "notes" },
    { name: "empty/", mode: 0o040755 },
  ]);
  const md = formatProjectMarkdown(project);
  expect(md).toContain("# Тестовый проект");
  expect(md).toContain("Файлов разобрано: 3/4 · Объявлений: 1 · Связей: 2 · Внешних зависимостей: 1 · Пробелов: 1");
  expect(md).toContain("## Структура и объявления\n\n- `empty/`\n- `notes.txt`\n- `web/helper.js` — `render` (L2–L4)");
  expect(md).toContain("## Подтверждённые связи\n\n- `web/index.html:2` → `web/main.js` (loads)\n- `web/main.js:1` → `web/helper.js` (imports)");
  expect(md).toContain("## Внешние зависимости\n\n- `react` (файлов: 2)");
  expect(md).toContain("## Охват и пробелы");
  expect(md).toContain("Неподдержанный формат: 1");
  expect(md).toContain("`web/main.js:3` — `Импортирует ./missing.js`. Цель не разрешена внутри снимка");
  const { map } = project;
  expect(formatProjectMarkdown({ ...project, map: {
    ...map, nodes: [...map.nodes].reverse(), edges: [...map.edges].reverse(),
    evidence: [...map.evidence].reverse(), coverage: [...map.coverage].reverse(), externals: [...map.externals!].reverse(),
  } })).toBe(md);
});

it("читает старый снимок без externals и экранирует пользовательский текст Markdown", async () => {
  const { project } = await importTestProject([
    { name: "index.html", text: '<script src="./file.js"></script>' },
    { name: "file.js", text: "const fn = () => 1;" },
  ]);
  const { externals: _externals, ...map } = project.map;
  const legacy = formatProjectMarkdown({ ...project, name: 'Проект\n<img src="x"> [ссылка](x)', map });
  expect(legacy).toContain("# Проект &lt;img src=");
  expect(legacy).toContain("Внешних зависимостей: 0");
  expect(legacy).not.toContain("## Внешние зависимости");
  expect(legacy).toContain("`index.html:1` → `file.js` (loads)");
  const hostileReference = "`` ![image](x)\n# heading <img>";
  const md = formatProjectMarkdown({ ...project, map: { ...map, externals: [
    { source: "file:index.html", kind: "loads", reference: hostileReference, evidenceIds: [] },
  ] } });
  expect(md).toContain("- ``` `` ![image](x) # heading <img> ``` (файлов: 1)");
  expect(md).not.toContain("\n# heading");
});

it("сокращает пути общей папки архива во всём экспорте", async () => {
  const { project } = await importTestProject([
    { name: "repo-sha/web/index.html", text: '<script src="./main.js"></script>' },
    { name: "repo-sha/web/main.js", text: 'import "./missing.js";\nexport function render() {}' },
    { name: "repo-sha/web/broken.py", text: "def missing(" },
    { name: "repo-sha/empty/", mode: 0o040755 },
  ]);
  const md = formatProjectMarkdown(project);
  expect(md).toContain("Корень архива: `repo-sha/`");
  expect(md).toContain("- `empty/`");
  expect(md).toContain("- `web/main.js` — `render` (L2)");
  expect(md).toContain("- `web/index.html:1` → `web/main.js` (loads)");
  expect(md).toContain("- `web/main.js:1` — `Импортирует ./missing.js`");
  expect(md).toContain("- `web/broken.py` — Грамматика не разобрала код");
  expect(md.match(/repo-sha\//gu)).toHaveLength(1);
});

it("сохраняет полные пути, когда пустая папка находится вне общей папки файлов", async () => {
  const { project } = await importTestProject([
    { name: "repo-sha/index.html", text: '<script src="./main.js"></script>' },
    { name: "repo-sha/main.js", text: "export const version = 1;" },
    { name: "other/empty/", mode: 0o040755 },
  ]);
  const md = formatProjectMarkdown(project);
  expect(md).not.toContain("Корень архива:");
  expect(md).toContain("- `other/empty/`");
  expect(md).toContain("- `repo-sha/index.html:1` → `repo-sha/main.js` (loads)");
});

it("добавляет обзор модулей Mermaid, сворачивает служебные каталоги и группирует повторяющиеся связи", async () => {
  const { project } = await importTestProject([
    { name: "app/main.py", text: "from core.util import first, second\n\ndef run():\n    from core.util import first\n    return first() + second()" },
    { name: "core/util.py", text: "def first():\n    return 1\n\ndef second():\n    return 2" },
    { name: ".git/HEAD", text: "ref: refs/heads/main\n" },
    { name: ".git/objects/ab/cd1234", bytes: Buffer.from([0x01, 0x02]) },
    { name: "node_modules/pkg/index.js", text: "export const x = 1;" },
  ]);
  const md = formatProjectMarkdown(project);
  expect(md).toContain("## Обзор модулей\n\n```mermaid\nflowchart LR\n  m0[\"app/ (1)\"]\n  m1[\"core/ (1)\"]\n  m0 --> m1\n```");
  expect(md).toContain("- `.git/` — Служебный каталог (файлов: 2)");
  expect(md).toContain("- `node_modules/` — Служебный каталог (файлов: 1)");
  expect(md).not.toContain(".git/HEAD");
  expect(md).not.toContain(".git/objects/ab/cd1234");
  expect(md).not.toContain("node_modules/pkg/index.js");
  expect(md.match(/- `\.git\/` — Служебный каталог \(файлов: 2\)/gu)).toHaveLength(2);
  expect(md).toContain("- `app/main.py:1, 4` → `core/util.py` (imports)");
  expect(md.match(/app\/main\.py.*`core\/util\.py` \(imports\)/gu)).toHaveLength(1);
});
