export type PreviewTone = "file" | "storage";

type ScenarioId = "imports" | "sql" | "export";

export type PreviewNode = {
  id: string;
  label: string;
  meta: string;
  path: string;
  tone: PreviewTone;
  x: number;
  y: number;
  snippetKey: string;
};

type PreviewEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
  kind: "imports" | "references";
  focusNodeId: string;
  snippetKey: string;
};

type PreviewSnippet = {
  path: string;
  title: string;
  fromLabel?: string;
  toLabel?: string;
  highlightLine: number;
  lines: readonly { n: number; text: string }[];
};

type PreviewScenario = {
  id: ScenarioId;
  label: string;
  description: string;
  crumb: string;
  defaultEdgeId: string;
  nodes: readonly PreviewNode[];
  edges: readonly PreviewEdge[];
};

type MethodStep = {
  id: string;
  title: string;
  summary: string;
  icon: "archive" | "layers" | "coverage" | "download";
  snippetKey: string;
};

export const IZNAN_LANGUAGE_GROUPS = [
  { label: "Web", items: ["TypeScript", "JavaScript", "HTML", "PHP"] },
  { label: "Системные", items: ["Go", "Rust", "C", "C++", "Swift"] },
  { label: "Платформы и скрипты", items: ["Java", "Kotlin", "C#", "Python", "Ruby"] },
  { label: "Данные и инфраструктура", items: ["SQL", "Shell", "Terraform / HCL"] },
] as const;

export const IZNAN_LANGUAGES = IZNAN_LANGUAGE_GROUPS.flatMap((group) => group.items);

export const SELF_MAP_SNIPPETS: Record<string, PreviewSnippet> = {
  "static-map-extract": {
    path: "src/server/map/static-map.ts",
    title: "Импортирует ./extract.js",
    fromLabel: "src/server/map/static-map.ts",
    toLabel: "src/server/map/extract.ts",
    highlightLine: 3,
    lines: [
      { n: 1, text: 'import posix from "path-browserify";' },
      { n: 2, text: 'import type { GraphGroup, GraphNode, SourceEvidence, StaticMap } from "../../domain/map-schema.js";' },
      { n: 3, text: 'import { extractFiles } from "./extract.js";' },
      { n: 4, text: 'import type { SourceFile } from "./extract.js";' },
      { n: 5, text: 'import { fileNodeId, resolveRelations } from "./relations.js";' },
    ],
  },
  "static-map-relations": {
    path: "src/server/map/static-map.ts",
    title: "Импортирует ./relations.js",
    fromLabel: "src/server/map/static-map.ts",
    toLabel: "src/server/map/relations.ts",
    highlightLine: 5,
    lines: [
      { n: 1, text: 'import posix from "path-browserify";' },
      { n: 2, text: 'import type { GraphGroup, GraphNode, SourceEvidence, StaticMap } from "../../domain/map-schema.js";' },
      { n: 3, text: 'import { extractFiles } from "./extract.js";' },
      { n: 4, text: 'import type { SourceFile } from "./extract.js";' },
      { n: 5, text: 'import { fileNodeId, resolveRelations } from "./relations.js";' },
    ],
  },
  "static-map-schema": {
    path: "src/server/map/static-map.ts",
    title: "Импортирует типы ../../domain/map-schema.js",
    fromLabel: "src/server/map/static-map.ts",
    toLabel: "src/domain/map-schema.ts",
    highlightLine: 2,
    lines: [
      { n: 1, text: 'import posix from "path-browserify";' },
      { n: 2, text: 'import type { GraphGroup, GraphNode, SourceEvidence, StaticMap } from "../../domain/map-schema.js";' },
      { n: 3, text: 'import { extractFiles } from "./extract.js";' },
      { n: 4, text: 'import type { SourceFile } from "./extract.js";' },
      { n: 5, text: 'import { fileNodeId, resolveRelations } from "./relations.js";' },
    ],
  },
  "extract-grammar": {
    path: "src/server/map/extract.ts",
    title: "Импортирует ./grammar.js",
    fromLabel: "src/server/map/extract.ts",
    toLabel: "src/server/map/grammar.ts",
    highlightLine: 6,
    lines: [
      { n: 2, text: 'import { syntaxForPath, type Syntax } from "../../domain/languages.js";' },
      { n: 3, text: 'import type { FileCoverage } from "../../domain/map-schema.js";' },
      { n: 4, text: 'import { hasBashShebang, parseBashCommentSubstitutions } from "./bash-source.js";' },
      { n: 5, text: 'import { readGoSource, resolveGoModules } from "./go-modules.js";' },
      { n: 6, text: 'import type { ParserFor } from "./grammar.js";' },
    ],
  },
  "schema-files-fk": {
    path: "tests/fixtures/sqlite-schema.sql",
    title: "Ссылается на snapshots",
    fromLabel: "snapshot_files (sqlite-schema.sql)",
    toLabel: "snapshots (sqlite-schema.sql)",
    highlightLine: 16,
    lines: [
      { n: 15, text: "CREATE TABLE snapshot_files (" },
      { n: 16, text: "  snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE," },
      { n: 17, text: "  path TEXT NOT NULL," },
      { n: 18, text: "  text TEXT," },
      { n: 19, text: "  bytes INTEGER NOT NULL CHECK (bytes >= 0)," },
      { n: 20, text: "  sha256 TEXT NOT NULL," },
      { n: 21, text: "  PRIMARY KEY (snapshot_id, path)" },
      { n: 22, text: ") STRICT;" },
    ],
  },
  "schema-snapshots-fk": {
    path: "tests/fixtures/sqlite-schema.sql",
    title: "Ссылается на projects",
    fromLabel: "snapshots (sqlite-schema.sql)",
    toLabel: "projects (sqlite-schema.sql)",
    highlightLine: 9,
    lines: [
      { n: 7, text: "CREATE TABLE snapshots (" },
      { n: 8, text: "  id TEXT PRIMARY KEY," },
      { n: 9, text: "  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE," },
      { n: 10, text: "  sha256 TEXT NOT NULL," },
      { n: 11, text: "  extractor_version TEXT NOT NULL," },
      { n: 12, text: "  static_map TEXT NOT NULL CHECK (json_valid(static_map))" },
      { n: 13, text: ") STRICT;" },
    ],
  },
  "schema-projects": {
    path: "tests/fixtures/sqlite-schema.sql",
    title: "Таблица projects",
    fromLabel: "tests/fixtures/sqlite-schema.sql",
    toLabel: "projects",
    highlightLine: 1,
    lines: [
      { n: 1, text: "CREATE TABLE projects (" },
      { n: 2, text: "  id TEXT PRIMARY KEY," },
      { n: 3, text: "  name TEXT NOT NULL," },
      { n: 4, text: "  created_at INTEGER NOT NULL" },
      { n: 5, text: ") STRICT;" },
    ],
  },
  "export-markdown-import": {
    path: "src/ui/project-workspace.tsx",
    title: "Импортирует export-markdown.js",
    fromLabel: "src/ui/project-workspace.tsx",
    toLabel: "src/domain/export-markdown.ts",
    highlightLine: 19,
    lines: [
      { n: 17, text: "import type { ArchitectureGraph, ExplorerGroup, GraphPath, MapNodeItem, MapScope } from \"../domain/graph.js\";" },
      { n: 18, text: "import type { GraphEdge, GraphNode, SourceEvidence } from \"../domain/map-schema.js\";" },
      { n: 19, text: "import { formatProjectMarkdown } from \"../domain/export-markdown.js\";" },
      { n: 20, text: "import { limits } from \"../domain/import-limits.js\";" },
      { n: 21, text: "import { markdownFilename } from \"../domain/project.js\";" },
    ],
  },
  "export-projects-import": {
    path: "src/ui/project-workspace.tsx",
    title: "Импортирует браузерное хранилище",
    fromLabel: "src/ui/project-workspace.tsx",
    toLabel: "src/browser/projects.ts",
    highlightLine: 23,
    lines: [
      { n: 21, text: "import { markdownFilename } from \"../domain/project.js\";" },
      { n: 22, text: "import type { Project, ProjectSummary } from \"../domain/project.js\";" },
      { n: 23, text: "import { deleteProject, getProject, listProjects } from \"../browser/projects.js\";" },
      { n: 24, text: "import { ArchitectureMap } from \"./architecture-map.js\";" },
      { n: 25, text: "import type { MapEdgeSelection } from \"./architecture-map.js\";" },
    ],
  },
  "export-database-import": {
    path: "src/ui/project-workspace.tsx",
    title: "Импортирует имя для скачивания",
    fromLabel: "src/ui/project-workspace.tsx",
    toLabel: "src/domain/project.ts",
    highlightLine: 21,
    lines: [
      { n: 19, text: "import { formatProjectMarkdown } from \"../domain/export-markdown.js\";" },
      { n: 20, text: "import { limits } from \"../domain/import-limits.js\";" },
      { n: 21, text: "import { markdownFilename } from \"../domain/project.js\";" },
      { n: 22, text: "import type { Project, ProjectSummary } from \"../domain/project.js\";" },
      { n: 23, text: "import { deleteProject, getProject, listProjects } from \"../browser/projects.js\";" },
    ],
  },
  "method-zip-filter": {
    path: "src/browser/zip-validation.ts",
    title: "Фильтр служебных каталогов и секретов",
    highlightLine: 56,
    lines: [
      { n: 54, text: "export function skippedPath(path: string) {" },
      { n: 55, text: "  const parts = path.toLowerCase().split(\"/\");" },
      { n: 56, text: "  if (parts.some((part) => [\".git\", \"node_modules\", \"__pycache__\", \".venv\"].includes(part))) return \"Служебный каталог\";" },
      { n: 57, text: "  const name = parts.at(-1)!;" },
      { n: 58, text: "  if (/^\\.env(?:[.-]|$)|^(?:id_rsa|id_ed25519|credentials|secrets?)(?:[.-]|$)|\\.(?:pem|key|pfx|p12)$/u.test(name)) {" },
    ],
  },
  "method-grammar-wasm": {
    path: "src/browser/import-worker.ts",
    title: "Загрузка WASM-грамматики по требованию",
    highlightLine: 12,
    lines: [
      { n: 10, text: "const wasmRoot = `/wasm/${process.env.NEXT_PUBLIC_IZNAN_WASM_VERSION}`;" },
      { n: 11, text: "const parserFor = createParserFor(async (name) => {" },
      { n: 12, text: "  const response = await fetch(`${wasmRoot}/tree-sitter-${name}.wasm`);" },
      { n: 13, text: "  if (!response.ok) throw new Error(\"Грамматика недоступна.\");" },
      { n: 14, text: "  return new Uint8Array(await response.arrayBuffer());" },
    ],
  },
  "method-relations-resolve": {
    path: "src/server/map/relations.ts",
    title: "Разделение подтверждённых связей и пробелов",
    highlightLine: 85,
    lines: [
      { n: 85, text: "      if (target) edges.push({ ...relation, target });" },
      { n: 86, text: '      else gaps.push({ ...relation, reason: reason ?? "Цель не разрешена внутри снимка" });' },
      { n: 87, text: "    }" },
      { n: 88, text: "  }" },
      { n: 89, text: "  return { edges, gaps, externals, nodes };" },
      { n: 90, text: "}" },
    ],
  },
  "method-export-md": {
    path: "src/ui/project-workspace.tsx",
    title: "Скачивание снимка в Markdown (.md)",
    highlightLine: 129,
    lines: [
      { n: 128, text: "  function downloadMarkdown() {" },
      { n: 129, text: "    const url = URL.createObjectURL(new Blob([formatProjectMarkdown(project)], { type: \"text/markdown;charset=utf-8\" }));" },
      { n: 130, text: "    const link = document.createElement(\"a\");" },
      { n: 131, text: "    link.href = url;" },
      { n: 132, text: "    link.download = markdownFilename(project.name);" },
    ],
  },
};

export const SELF_MAP_SCENARIOS: readonly PreviewScenario[] = [
  {
    id: "imports",
    label: "Импорты модулей",
    description: "Статические связи между файлами ведут к\u00A0точной строке import.",
    crumb: "src / server / map",
    defaultEdgeId: "e-map-extract",
    nodes: [
      {
        id: "static-map",
        label: "static-map.ts",
        meta: "файл · 2 симв.",
        path: "src/server/map/static-map.ts",
        tone: "file",
        x: 20,
        y: 22,
        snippetKey: "static-map-extract",
      },
      {
        id: "extract",
        label: "extract.ts",
        meta: "файл · 3 симв.",
        path: "src/server/map/extract.ts",
        tone: "file",
        x: 80,
        y: 22,
        snippetKey: "extract-grammar",
      },
      {
        id: "relations",
        label: "relations.ts",
        meta: "файл · 5 симв.",
        path: "src/server/map/relations.ts",
        tone: "file",
        x: 80,
        y: 52,
        snippetKey: "method-relations-resolve",
      },
      {
        id: "map-schema",
        label: "map-schema.ts",
        meta: "domain · типы",
        path: "src/domain/map-schema.ts",
        tone: "file",
        x: 80,
        y: 82,
        snippetKey: "static-map-schema",
      },
    ],
    edges: [
      {
        id: "e-map-extract",
        from: "static-map",
        to: "extract",
        label: "./extract.js",
        kind: "imports",
        focusNodeId: "static-map",
        snippetKey: "static-map-extract",
      },
      {
        id: "e-map-relations",
        from: "static-map",
        to: "relations",
        label: "./relations.js",
        kind: "imports",
        focusNodeId: "relations",
        snippetKey: "static-map-relations",
      },
      {
        id: "e-map-schema",
        from: "static-map",
        to: "map-schema",
        label: "map-schema.js",
        kind: "imports",
        focusNodeId: "map-schema",
        snippetKey: "static-map-schema",
      },
    ],
  },
  {
    id: "sql",
    label: "Схема SQLite",
    description: "Таблицы и\u00A0внешние ключи из\u00A0.sql видны как узлы БД и\u00A0ссылки.",
    crumb: "tests / fixtures / sqlite-schema.sql",
    defaultEdgeId: "e-files-snapshots",
    nodes: [
      {
        id: "snapshot-files",
        label: "snapshot_files",
        meta: "таблица · БД",
        path: "tests/fixtures/sqlite-schema.sql",
        tone: "storage",
        x: 20,
        y: 26,
        snippetKey: "schema-files-fk",
      },
      {
        id: "snapshots",
        label: "snapshots",
        meta: "таблица · БД",
        path: "tests/fixtures/sqlite-schema.sql",
        tone: "storage",
        x: 80,
        y: 26,
        snippetKey: "schema-snapshots-fk",
      },
      {
        id: "projects",
        label: "projects",
        meta: "таблица · БД",
        path: "tests/fixtures/sqlite-schema.sql",
        tone: "storage",
        x: 80,
        y: 74,
        snippetKey: "schema-projects",
      },
    ],
    edges: [
      {
        id: "e-files-snapshots",
        from: "snapshot-files",
        to: "snapshots",
        label: "FK → snapshots",
        kind: "references",
        focusNodeId: "snapshot-files",
        snippetKey: "schema-files-fk",
      },
      {
        id: "e-snapshots-projects",
        from: "snapshots",
        to: "projects",
        label: "FK → projects",
        kind: "references",
        focusNodeId: "snapshots",
        snippetKey: "schema-snapshots-fk",
      },
    ],
  },
  {
    id: "export",
    label: "Хранилище и экспорт .md",
    description: "Хранилище браузера связывает снимок, исходники и\u00A0выгрузку Markdown.",
    crumb: "src / ui / project-workspace.tsx",
    defaultEdgeId: "e-export-md",
    nodes: [
      {
        id: "export-route",
        label: "project-workspace.tsx",
        meta: "браузер · карта",
        path: "src/ui/project-workspace.tsx",
        tone: "file",
        x: 18,
        y: 22,
        snippetKey: "export-markdown-import",
      },
      {
        id: "export-md",
        label: "export-markdown.ts",
        meta: "файл · 8 симв.",
        path: "src/domain/export-markdown.ts",
        tone: "file",
        x: 82,
        y: 22,
        snippetKey: "export-markdown-import",
      },
      {
        id: "projects-store",
        label: "projects.ts",
        meta: "браузер · IndexedDB",
        path: "src/browser/projects.ts",
        tone: "file",
        x: 82,
        y: 52,
        snippetKey: "export-projects-import",
      },
      {
        id: "database",
        label: "project.ts",
        meta: "domain · снимок",
        path: "src/domain/project.ts",
        tone: "file",
        x: 82,
        y: 82,
        snippetKey: "export-database-import",
      },
    ],
    edges: [
      {
        id: "e-export-md",
        from: "export-route",
        to: "export-md",
        label: "export-markdown.js",
        kind: "imports",
        focusNodeId: "export-route",
        snippetKey: "export-markdown-import",
      },
      {
        id: "e-export-projects",
        from: "export-route",
        to: "projects-store",
        label: "projects.js",
        kind: "imports",
        focusNodeId: "projects-store",
        snippetKey: "export-projects-import",
      },
      {
        id: "e-export-db",
        from: "export-route",
        to: "database",
        label: "project.js",
        kind: "imports",
        focusNodeId: "database",
        snippetKey: "export-database-import",
      },
    ],
  },
];

export const METHOD_STEPS: readonly MethodStep[] = [
  {
    id: "filter",
    title: "Чтение ZIP и фильтр шума",
    summary: "Отсекает .git, node_modules, секреты, дампы и\u00A0бинарные файлы с\u00A0явной причиной в\u00A0охвате.",
    icon: "archive",
    snippetKey: "method-zip-filter",
  },
  {
    id: "ast",
    title: "AST 17 языков в браузере",
    summary: "Использует Tree-sitter WASM и\u00A0parse5 для HTML. Грамматики загружаются по\u00A0мере анализа, ZIP остаётся в\u00A0браузере.",
    icon: "layers",
    snippetKey: "method-grammar-wasm",
  },
  {
    id: "relations",
    title: "Точные связи и честный охват",
    summary: "Разделяет подтверждённые связи, внешние пакеты и неразрешённые ссылки без додумываний.",
    icon: "coverage",
    snippetKey: "method-relations-resolve",
  },
  {
    id: "export",
    title: "Снимок в браузере и экспорт .md",
    summary: "Хранит карту с\u00A0точными строками локально и\u00A0выгружает её одним Markdown-файлом с\u00A0обзором модулей.",
    icon: "download",
    snippetKey: "method-export-md",
  },
];
