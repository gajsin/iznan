import { spawnSync } from "node:child_process";
import {
  appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const npm = process.env.npm_execpath;
const args = new Set(process.argv.slice(2));
if (!npm || [...args].some((arg) => !["--keep-build", "--negative"].includes(arg))) {
  throw new Error("Используй npm run check:ui [-- --keep-build] [-- --negative].");
}

const temporaryRoot = resolve(tmpdir());
const snapshot = mkdtempSync(join(temporaryRoot, "iznan-ui-"));
let keepBuild = false;

function run(argv, { buildId, expectedFailure, skipCase } = {}) {
  const result = spawnSync(process.execPath, argv, {
    cwd: snapshot,
    windowsHide: true,
    env: { ...process.env, IZNAN_UI_BUILD_ID: buildId ?? "", IZNAN_UI_SKIP_CASE: skipCase ?? "", NEXT_TELEMETRY_DISABLED: "1" },
    encoding: "utf8",
    stdio: expectedFailure ? "pipe" : "inherit",
  });
  if (result.error) throw result.error;
  if (expectedFailure) {
    const output = (result.stdout ?? "") + (result.stderr ?? "");
    if (!result.status || !output.includes(expectedFailure)) {
      throw new Error(`Ожидалась ошибка «${expectedFailure}».\n${output}`);
    }
    console.log(`Контрольное нарушение обнаружено: ${expectedFailure}`);
  } else if (result.status !== 0) {
    throw new Error(`Команда ${argv.slice(1).join(" ")} завершилась со статусом ${result.status ?? result.signal}.`);
  }
}

function build() {
  const buildPath = join(snapshot, ".next", "BUILD_ID");
  rmSync(buildPath, { force: true });
  run([npm, "run", "build"]);
  const id = readFileSync(buildPath, "utf8").trim();
  if (!id) throw new Error("У новой сборки отсутствует BUILD_ID.");
  console.log(`Проверяется сборка ${id}`);
  return id;
}

function browserCheck(id, options) {
  run([join(snapshot, "node_modules/vitest/vitest.mjs"), "run", "--mode", "ui"], { buildId: id, ...options });
}

function negativeChecks(id) {
  const mutations = [
    ["app/contract-negative/page.tsx", () => 'export default function Negative(){return <p>Проба</p>}', "Маршрут app/contract-negative/page.tsx"],
    ["src/ui/brand-header.tsx", (source) => source + '\nexport function ContractNegative(){return <p>Проба</p>}\n', "Визуальный рендерер src/ui/brand-header.tsx:ContractNegative"],
    ["src/ui/contract-negative.css", () => ".contract-negative { color: var(--ink); }", "CSS src/ui/contract-negative.css"],
    ["src/ui/brand-header.tsx", (source) => source.replace('<div className="header-left">', '<div className="header-left"><span className="rail-btn">Проба</span>'),
      "BrandHeader — визуальная ветка rail не указана в контракте"],
    ["app/styles/workspace.css", (source) => source + "\n@layer layout { .contract-negative { color: var(--ink); } }\n",
      "app/styles/workspace.css — селектор .contract-negative без визуальной роли"],
    ["app/styles/workspace.css", (source) => source.replace(".canvas-workspace {", ".canvas-workspace { --paper: var(--danger);"),
      'токен "--paper" задаётся только в design-system/tokens.json'],
    ["app/styles/workspace.css", (source) => source.replace("background: var(--paper);", "background: rebeccapurple;"),
      "сырой цвет в \"background: rebeccapurple\""],
    ["app/styles/workspace.css", (source) => source.replace("    border: 1px solid var(--line);", "    border: 1px solid rebeccapurple;"),
      "сырой цвет в \"border: 1px solid rebeccapurple\""],
    ["design-system/controls.css", (source) => source.replace("color-mix(in srgb, var(--line) 60%, var(--paper))", "color-mix(in srgb, rebeccapurple 60%, var(--paper))"),
      "сырой цвет в \"background-image:"],
    ["app/styles/workspace.css", (source) => source.replace("gap: var(--space-3);", "gap: 17px;"),
      "gap: 17px\" использует сырые единицы"],
    ["app/styles/workspace.css", (source) => source.replace("@layer layout", "@layer emergency"),
      "Слой CSS app/styles/workspace.css: emergency"],
    ["app/styles/workspace.css", (source) => source.replace("(max-width: 900px)", "(width > 733px) and (width <= 900px)"),
      'брейкпоинт "733px" не объявлен'],
    ["app/styles/landing.css", (source) => source + "\n@layer layout { .hero-intro h1 { color: var(--danger); } }\n",
      "Селектор CSS app/styles/landing.css: .hero-intro h1 — вне контракта"],
    ["design-system/contract.json", (source) => {
      const contract = JSON.parse(source);
      contract.checks.workspace.states.overview.targets[".float-brand-link"] = "prose";
      return JSON.stringify(contract);
    },
      "workspace/overview .float-brand-link — роль prose расходится с владельцем селектора"],
  ];
  for (const [file, change, diagnostic] of mutations) {
    const path = join(snapshot, file);
    const original = existsSync(path) ? readFileSync(path, "utf8") : null;
    mkdirSync(dirname(path), { recursive: true });
    try {
      const changed = change(original ?? "");
      if (changed === original) throw new Error(`Контрольное изменение не применилось: ${file}.`);
      writeFileSync(path, changed);
      run(["scripts/check-styles.mjs"], { expectedFailure: diagnostic });
    } finally {
      if (original) writeFileSync(path, original);
      else rmSync(path, { force: true });
    }
  }

  browserCheck(id, { skipCase: "empty-workspace/initial", expectedFailure: "Непроверенные состояния: empty-workspace/initial" });

  const styles = [
    ["app/styles/workspace.css", "layout", ".code-row { border: 1px solid var(--line); }", "закрытая рамка без роли"],
    ["design-system/controls.css", "controls", ".tok-call { color: var(--ink); }", "(code-call)"],
  ];
  for (const [file, layer, rule, expectedFailure] of styles) {
    const css = join(snapshot, file);
    const originalCss = readFileSync(css, "utf8");
    try {
      appendFileSync(css, `\n@layer ${layer} { ${rule} }\n`);
      run([npm, "run", "check:styles"]);
      browserCheck(build(), { expectedFailure });
    } finally {
      writeFileSync(css, originalCss);
    }
  }
  const restored = build();
  run([npm, "run", "check:styles"]);
  browserCheck(restored);
  return restored;
}

try {
  const excluded = new Set(["node_modules", "tsconfig.tsbuildinfo", "coverage", "next-env.d.ts"]);
  for (const entry of readdirSync(root)) {
    if (entry.startsWith(".") || excluded.has(entry)) continue;
    cpSync(join(root, entry), join(snapshot, entry), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(snapshot, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  run([npm, "run", "check:styles"]);
  let id = build();
  browserCheck(id);
  if (args.has("--negative")) id = negativeChecks(id);
  if (args.has("--keep-build")) {
    keepBuild = true;
    console.log(`Проверенная сборка ${id}: ${snapshot}`);
  }
} finally {
  const name = relative(temporaryRoot, snapshot);
  if (!keepBuild && /^iznan-ui-[a-zA-Z0-9]+$/u.test(name)) rmSync(snapshot, { recursive: true, force: true });
}
