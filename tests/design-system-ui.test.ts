import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempDisposableSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { chromium } from "playwright-core";
import type { Browser, Locator, Page } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import contract from "../design-system/contract.json" with { type: "json" };
import tokens from "../design-system/tokens.json" with { type: "json" };
import { limits } from "../src/domain/import-limits.js";
import { IZNAN_LANGUAGES } from "../src/ui/self-map-preview.js";
import { designUiZip, legacyHttpSnapshot } from "./fixtures/design-ui.js";
import { abortNextWrite, holdArchiveWorker, holdStorageFailure, importProject, openedProjectId, savedProject, seedProject } from "./fixtures/browser-projects.js";
import { launch, stop } from "./fixtures/local-server.js";
import { fixedZipStream } from "./fixtures/zip.js";

type Context = keyof typeof contract.checks;
type StyleRule = { noFrame?: boolean; radius?: string; minHeight?: string; icon?: string; font?: string };
const root = resolve(import.meta.dirname, "..");
const proofPath = "workspace/ten/file0.js";
const temporaryRoot = resolve(tmpdir());
const fixtureNames = ["Проект сверки", "Проект сверки", "Репозиторий с длинным именем ".repeat(3), "Ещё один", "Карта C", "Карта D"];
const authoredClasses = Object.values(contract.selectors).flat();
const compactMapWidth = Number.parseInt(tokens.breakpoints["map-compact"], 10);

let browser: Browser | undefined;

function launchChrome(ignoreDefaultArgs?: string[]) {
  const path = process.env.IZNAN_CHROMIUM_PATH;
  return chromium.launch({ ...(path ? { executablePath: path } : { channel: "chrome" }), ignoreDefaultArgs });
}

beforeAll(async () => {
  expect(process.env.IZNAN_UI_BUILD_ID, "Запусти набор через npm run check:ui").toBeTruthy();
  expect(readFileSync(join(root, ".next", "BUILD_ID"), "utf8").trim()).toBe(process.env.IZNAN_UI_BUILD_ID);
  try {
    browser = await launchChrome();
  } catch (error) {
    throw new Error("Для check:ui нужен установленный Google Chrome или IZNAN_CHROMIUM_PATH к Chromium.", { cause: error });
  }
}, 25_000);

afterAll(async () => { await browser?.close(); });

async function checkElements(page: Page, selector: string, rules: StyleRule, label: string) {
  const { findings, measured } = await page.locator(selector).evaluateAll((nodes, { expectations, computed }) => {
    const rootStyle = getComputedStyle(document.documentElement);
    const token = (key: string) => rootStyle.getPropertyValue(`--${key}`).trim();
    const visible = nodes.filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(node).visibility === "visible";
    });
    if (!visible.length) return { findings: ["обязательный элемент отсутствует или скрыт"], measured: [] };

    const probe = document.createElement("span");
    probe.hidden = true;
    probe.style.borderStyle = "solid";
    probe.style.outlineStyle = "solid";
    document.documentElement.append(probe);
    const expected = new Map<string, string>();
    function styleValue(property: string, value: string) {
      const key = `${property}:${value}`;
      if (!expected.has(key)) {
        probe.style.setProperty(property, ["transparent", "0px", "none"].includes(value) ? value : `var(--${value})`);
        expected.set(key, getComputedStyle(probe).getPropertyValue(property));
      }
      return expected.get(key);
    }
    const compareStyle = (node: Element, properties: Record<string, string>) =>
      Object.entries(properties).flatMap(([property, value]) => {
        const actual = getComputedStyle(node).getPropertyValue(property);
        const target = styleValue(property, value);
        return actual === target ? [] : [`${property}: ${actual}, ожидалось ${target} (${value})`];
      });

    const measured = new Set<string>();
    const problems = visible.flatMap((node, index) => {
      const problems: string[] = [];
      const style = getComputedStyle(node);
      if (expectations.noFrame) {
        const sides = ["top", "right", "bottom", "left"];
        const frame = sides.every((side) => Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0
          && !["none", "hidden"].includes(style.getPropertyValue(`border-${side}-style`))
          && !/^(?:transparent|rgba\([^)]*,\s*0\s*\))$/u.test(style.getPropertyValue(`border-${side}-color`)));
        const insetFrame = /0px\s+0px\s+0px\s+(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)px\s+inset/u.test(style.boxShadow);
        const outline = Number.parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none"
          && !node.matches(":focus-visible");
        if (frame || insetFrame || outline) problems.push("закрытая рамка без роли");
      }
      if (expectations.radius) {
        for (const corner of ["top-left", "top-right", "bottom-right", "bottom-left"]) {
          problems.push(...compareStyle(node, { [`border-${corner}-radius`]: expectations.radius }));
        }
      }
      if (expectations.font) problems.push(...compareStyle(node, { "font-family": expectations.font }));
      if (expectations.minHeight && node.getBoundingClientRect().height + 0.1 < Number.parseFloat(token(expectations.minHeight))) {
        problems.push(`высота цели меньше ${token(expectations.minHeight)}`);
      }
      if (expectations.icon) {
        const icon = node.querySelector(".ui-icon");
        const size = icon?.getBoundingClientRect();
        const expected = Number.parseFloat(token(expectations.icon));
        if (size?.width !== expected || size?.height !== expected) problems.push(`иконка должна иметь размер ${expected}×${expected}`);
      }
      for (const [selector, properties] of Object.entries(computed)) {
        const targets = node.matches(selector) ? [node] : expectations.font && /^\.tok-/u.test(selector) ? node.querySelectorAll(selector) : [];
        if (targets.length) measured.add(selector);
        for (const target of targets) problems.push(...compareStyle(target, properties));
      }
      return problems.map((problem) => `экземпляр ${index + 1}: ${problem}`);
    });
    probe.remove();
    return { findings: problems, measured: [...measured] };
  }, { expectations: rules, computed: contract.computed as Record<string, Record<string, string>> });
  if (findings.length) throw new Error(`${label} ${selector} — ${findings.join(", ")}`);
  return measured;
}

function coverage() {
  const executed = new Map<string, Set<string>>();
  const computed = new Set<string>();
  return {
    async check(page: Page, context: Context, state: string) {
      if (`${context}/${state}` === process.env.IZNAN_UI_SKIP_CASE) return;
      const definition = contract.checks[context];
      const scenario = (definition.states as Record<string, { targets: Record<string, keyof typeof contract.roles> }>)[state];
      if (!scenario) throw new Error(`В контракте отсутствует ${context}/${state}.`);
      const { pathname } = new URL(page.url());
      if (definition.route === "/projects/[projectId]") expect(pathname).toMatch(/^\/projects\/[^/]+$/u);
      else if (definition.route !== "404") expect(pathname).toBe(definition.route);
      const theme = await page.locator("html").getAttribute("data-theme");
      const label = `${pathname} ${theme} ${page.viewportSize()?.width}px ${context}/${state}`;
      const unknownClasses = await page.evaluate(({ authored, external }) => {
        const allowed = new Set(authored);
        const unknown = new Set<string>();
        for (const element of document.body.querySelectorAll("[class]")) {
          const graph = element.closest(external.scope);
          for (const name of element.classList) {
            if (allowed.has(name)) continue;
            if (graph && (external.classes.includes(name) || external.prefixes.some((prefix) => name.startsWith(prefix)))) continue;
            unknown.add(name);
          }
        }
        return [...unknown];
      }, { authored: authoredClasses, external: contract.externalClasses });
      expect(unknownClasses, `${label} — классы вне каталога`).toEqual([]);
      for (const [selector, role] of Object.entries(scenario.targets)) {
        const definition = contract.roles[role];
        await page.locator(selector).filter({ visible: true }).first().waitFor({ state: "visible" });
        const measured = await checkElements(page, selector, "rules" in definition ? definition.rules : {}, `${label} ${role}`);
        measured.forEach((name) => computed.add(name));
      }
      const key = `${context}/${state}`;
      const viewports = executed.get(key) ?? new Set<string>();
      viewports.add(`${theme}/${page.viewportSize()?.width}`);
      executed.set(key, viewports);
    },
    finish() {
      const missing = Object.entries(contract.checks)
        .flatMap(([context, group]) => Object.keys(group.states).map((state) => `${context}/${state}`))
        .filter((name) => !executed.has(name));
      if (missing.length) throw new Error(`Непроверенные состояния: ${missing.join(", ")}`);
      const missingStyles = Object.keys(contract.computed).filter((selector) => !computed.has(selector));
      if (missingStyles.length) throw new Error(`Не измерены обязательные стили: ${missingStyles.join(", ")}`);
      const viewports = new Set([...executed.values()].flatMap((values) => [...values]));
      console.log(`Контракт: ${executed.size} состояний, ${computed.size} правил вычисленных стилей. Маршрутов: ${Object.keys(contract.checks).length}. Тема/ширина: ${[...viewports].join(", ")}.`);
    },
  };
}

type Check = ReturnType<typeof coverage>["check"];
const projectsButton = (page: Page) => page.locator("header").getByRole("button", { name: "Проекты", exact: true });
const formProjectsButton = (page: Page) => page.locator("#upload-archive").getByRole("button", { name: "Проекты", exact: true });
const graphNode = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const code = (page: Page) => page.locator("[data-evidence-code]");
const miniButton = (page: Page) => page.getByRole("button", { name: "Мини-карта", exact: true });

async function expectCanvasGrid(canvas: Locator) {
  const size = tokens.layout["canvas-grid-size"];
  expect(await canvas.evaluate((element) => getComputedStyle(element).backgroundSize)).toBe(`${size}, ${size}`);
}

async function publicProjects(base: string, page: Page, check: Check, count: number, id: string) {
  await page.goto(base);
  await formProjectsButton(page).press("Enter");
  await page.waitForURL(base + "/projects/" + id);
  const switcher = page.getByRole("button", { name: /Сменить проект, текущий проект/ });
  await switcher.press("Enter");
  const picker = page.locator("#workspace-projects");
  await check(page, "workspace", `projects-${count}`);
  expect(await picker.locator(".saved-projects-row").count()).toBe(count);
  expect(await picker.locator('[aria-current="page"]').count()).toBe(1);
  expect(await page.locator("dialog[open]").count()).toBe(0);
  expect(await picker.getByRole("textbox").count()).toBe(count >= 6 ? 1 : 0);
  if (count === 6) {
    const filter = picker.getByRole("textbox", { name: "Фильтр сохранённых проектов" });
    await filter.fill("уникальные ненайденные данные");
    await picker.getByText(/ничего не найдено/).waitFor();
    await filter.fill("Проект сверки");
    expect(await picker.locator(".saved-projects-row").count()).toBe(2);
    await filter.clear();
    await page.setViewportSize({ width: 320, height: 844 });
    const currentProject = picker.locator('[aria-current="page"] .saved-projects-name');
    expect(await currentProject.textContent()).toBe(fixtureNames[2].trim());
    expect((await currentProject.boundingBox())!.width).toBeGreaterThan(140);
    await switcher.press("Escape");
    const search = page.locator(".float-search-trigger");
    expect(await search.innerText()).toBe("Найти");
    const bounds = (await search.boundingBox())!;
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1280, height: 900 });
  }
}

async function emptyWorkspace(base: string, page: Page, check: Check) {
  await projectsButton(page).click();
  await page.waitForURL(base + "/projects");
  await check(page, "empty-workspace", "initial");
  const input = page.locator("main #archive");
  await page.locator("#archive-hint").waitFor({ state: "visible" });
  expect(await input.getAttribute("aria-describedby")).toBe("archive-hint");
  const chooser = async () => {
    const [dialog] = await Promise.all([page.waitForEvent("filechooser"), input.click()]);
    return dialog;
  };
  expect(await page.locator("header #archive").count()).toBe(0);
  expect(await page.locator(".canvas-tools, .canvas-zoom-bar, .float-breadcrumbs").count()).toBe(0);
  await (await chooser()).setFiles([]);
  expect(await page.locator(".console-submit").count()).toBe(0);
  await input.setInputFiles({ name: "document.txt", mimeType: "text/plain", buffer: Buffer.from("abc") });
  await page.getByRole("alert").getByText("Выбери файл .zip.").waitFor();
  expect(await input.getAttribute("aria-describedby")).toBe("archive-hint archive-error");
  await input.setInputFiles({ name: "empty.zip", mimeType: "application/zip", buffer: Buffer.alloc(0) });
  await page.getByText("Архив пуст.", { exact: true }).waitFor();
  await input.setInputFiles({ name: "очень-длинное-имя-".repeat(10) + ".zip", mimeType: "application/zip", buffer: Buffer.from("broken") });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.getByRole("heading", { name: "Карта", exact: true }).click();
  await check(page, "empty-workspace", "selected");
  const file = await page.locator(".console-file").boundingBox();
  const header = await page.locator(".canvas-topbar").boundingBox();
  const stack = await page.locator(".canvas-empty > .stack").boundingBox();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(Math.abs((stack!.x + stack!.width / 2) - 160)).toBeLessThanOrEqual(2);
  expect(file!.x).toBeGreaterThanOrEqual(0);
  expect(file!.x + file!.width).toBeLessThanOrEqual(320);
  expect(file!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
  const submit = page.locator(".console-submit");
  await holdArchiveWorker(page, async () => {
    await submit.click();
    await check(page, "empty-workspace", "uploading");
  });
  await check(page, "empty-workspace", "error");
  await page.getByRole("button", { name: "Очистить" }).click();
  await input.and(page.locator(":focus")).waitFor();
  await (await chooser()).setFiles({ name: fixtureNames[0] + ".zip", mimeType: "application/zip", buffer: designUiZip });
  await submit.click();
  const id = await openedProjectId(page, base);
  await page.goBack();
  await page.waitForURL(base + "/");
  await page.locator("#archive:enabled").waitFor();
  await page.setViewportSize({ width: 1280, height: 900 });
  return id;
}

async function themeControls(page: Page, check: Check, theme: "light" | "dark") {
  const opposite = theme === "dark" ? "light" : "dark";
  const root = page.locator("html");
  const toggle = page.locator(".theme-toggle");
  const sample = page.locator(".preview-stage-node").first();
  const duration = () => sample.evaluate((node) => getComputedStyle(node).transitionDuration);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator(".preview-scenarios").getByRole("button", { name: /Схема SQLite/u }).click();
  expect(Number.parseFloat(await duration())).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(Number.parseFloat(await duration())).toBe(0);
  await page.locator(".preview-scenarios").getByRole("button", { name: /Импорты модулей/u }).click();
  await toggle.press("Enter");
  await expect.poll(() => root.getAttribute("data-theme")).toBe(opposite);
  expect(await root.getAttribute("data-theme-reveal")).toBeNull();
  await check(page, "home", "theme");
  await toggle.press("Enter");
  await expect.poll(() => root.getAttribute("data-theme")).toBe(theme);
}

async function expectFocusLine(control: Locator) {
  const styles = await control.evaluate((element) => {
    const indicator = getComputedStyle(element, "::after");
    return {
      outline: getComputedStyle(element).outlineStyle,
      line: indicator.borderBottomWidth,
      lineStyle: indicator.borderBottomStyle,
    };
  });
  expect(styles).toEqual({ outline: "none", line: "2px", lineStyle: "solid" });
}

async function home(base: string, page: Page, check: Check, theme: "light" | "dark") {
  await page.goto(base);
  await check(page, "home", "initial");
  await themeControls(page, check, theme);
  const footerLink = page.locator(".site-footer-copy a");
  expect(await footerLink.evaluate((link) => getComputedStyle(link).textDecorationLine)).toBe("underline");
  expect(await page.locator(".brand-link").evaluate((link) => getComputedStyle(link).textDecorationLine)).toBe("none");
  const projectEntry = projectsButton(page);
  expect(await page.locator(".header-actions").getByRole("button", { name: "Проекты" }).count()).toBe(1);
  await page.locator(".theme-toggle").press("Shift+Tab");
  await projectEntry.and(page.locator(":focus-visible")).waitFor();
  await expectFocusLine(projectEntry);
  await page.locator(".theme-toggle").press("Tab");
  expect(await page.locator("#archive:focus-visible").count()).toBe(1);
  await expectFocusLine(page.locator(".archive-picker"));
  await page.locator("#archive").press("Tab");
  await formProjectsButton(page).and(page.locator(":focus-visible")).waitFor();
  await expectFocusLine(formProjectsButton(page));
  await check(page, "home", "method");
  const methodSection = page.locator("#capabilities");
  const filterStep = methodSection.getByRole("button", { name: /Чтение ZIP и фильтр шума/u });
  const astStep = methodSection.getByRole("button", { name: /AST 17 языков в браузере/u });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await filterStep.press("Tab");
  await astStep.and(page.locator(":focus-visible")).waitFor();
  await expectFocusLine(astStep);
  await astStep.press("Enter");
  expect(await astStep.getAttribute("aria-pressed")).toBe("true");
  expect(await methodSection.locator(".method-proof-code .is-focus").textContent()).toContain("fetch(");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await filterStep.press("Space");
  expect(await methodSection.locator(".method-proof-code .is-focus").textContent()).toContain('parts.some((part) => [".git"');
  await check(page, "home", "demo-import");
  await expectCanvasGrid(page.locator(".preview-pane-canvas"));
  const activeTab = page.locator(".preview-tab.is-active");
  const tabHeight = await activeTab.evaluate((tab) => tab.getBoundingClientRect().height);
  for (const [name, state] of [[/Схема SQLite/u, "demo-ast"], [/Хранилище и экспорт \.md/u, "demo-proof"]] as const) {
    const scene = page.locator(".preview-scenarios").getByRole("button", { name });
    await scene.press("Enter");
    expect(await scene.getAttribute("aria-pressed")).toBe("true");
    await check(page, "home", state);
    expect(Math.abs(await activeTab.evaluate((tab) => tab.getBoundingClientRect().height) - tabHeight)).toBeLessThanOrEqual(2);
  }
  expect(await activeTab.count()).toBe(1);

  const sourceJump = page.locator(".preview-source-jump");
  expect(await sourceJump.isVisible()).toBe(false);
  const activeGraph = page.locator(".preview-graph-scene");
  const edge = activeGraph.locator(".preview-edge-btn:not([aria-pressed=true])").first();
  const tracingPath = activeGraph.locator(".preview-svg-path[data-tracing]");
  const normalPath = activeGraph.locator(".preview-svg-edge:not(.is-active) .preview-svg-path").first();
  expect(await normalPath.evaluate((path) => getComputedStyle(path).strokeWidth)).toBe(tokens.control["preview-edge"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await edge.press("Enter");
  expect(await tracingPath.evaluate((path) => getComputedStyle(path).animationName)).toBe("preview-edge-trace");
  expect(await tracingPath.evaluate((path) => getComputedStyle(path).strokeWidth)).toBe(tokens.control["preview-edge-active"]);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  const sourceLine = page.locator(".preview-inspector-panel .preview-code-row.is-focus");
  await sourceJump.press("Enter");
  await sourceLine.and(page.locator(":focus")).waitFor();
  await expectFocusLine(sourceLine);
  const lineNumber = await sourceLine.locator(".preview-code-gutter").textContent();
  expect(await sourceJump.textContent()).toContain(`К строке ${lineNumber}`);
  expect(await sourceLine.evaluate((line) => {
    const { top, bottom } = line.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  })).toBe(true);
  expect(await tracingPath.evaluate((path) => getComputedStyle(path).animationName)).toBe("none");
  await check(page, "home", "demo-mobile-source");

  await page.setViewportSize({ width: 320, height: 844 });
  const stage = page.locator(".preview-stage-scroll");
  for (const name of [/Импорты модулей/u, /Схема SQLite/u, /Хранилище и экспорт \.md/u]) {
    await page.locator(".preview-scenarios").getByRole("button", { name }).press("Enter");
    await stage.scrollIntoViewIfNeeded();
    expect(await stage.evaluate((node) => node.scrollWidth === node.clientWidth)).toBe(true);
    expect(await activeGraph.locator(".preview-edge-btn").evaluateAll((buttons) =>
      buttons.every((button) => {
        const { left, top, width, height } = button.getBoundingClientRect();
        return [0.14, 0.5, 0.86].every((part) =>
          button.contains(document.elementFromPoint(left + width * part, top + height / 2)));
      }))).toBe(true);
  }

  await page.setViewportSize({ width: 1165, height: 580 });
  const header = page.locator(".site-header");
  expect((await header.boundingBox())!.height).toBe(56);
  expect(await page.locator(".hero-demo").evaluate((demo) => demo.getBoundingClientRect().top + scrollY)).toBeLessThan(400);
  const footer = page.locator(".site-footer");
  expect((await footer.boundingBox())!.height).toBe(104);
  expect(await page.getByRole("link", { name: "Дизайн-система", exact: true }).count()).toBe(1);
  for (const [name, href] of [["GitHub", "https://github.com/gajsin/iznan"], ["Telegram", "https://t.me/gajsinn"]]) {
    const link = footer.getByRole("link", { name, exact: true });
    expect(await link.getAttribute("href")).toBe(href);
    expect(await link.getAttribute("target")).toBe("_blank");
    expect(await link.locator(".ui-icon").count()).toBe(1);
    expect(await link.textContent()).toBe("");
    const bounds = await link.boundingBox();
    expect([bounds!.width, bounds!.height]).toEqual([32, 40]);
  }
  const [github, telegram] = await Promise.all(["GitHub", "Telegram"].map((name) =>
    footer.getByRole("link", { name, exact: true }).boundingBox()));
  expect(telegram!.x).toBe(github!.x + github!.width);
  for (const name of ["GitHub", "Telegram"]) {
    const socialIcon = footer.getByRole("link", { name, exact: true }).locator(".ui-icon");
    expect(await socialIcon.getAttribute("fill")).toBe("currentColor");
    expect(await socialIcon.getAttribute("stroke")).toBe("none");
  }
  const prepare = page.getByRole("heading", { name: "Подготовка ZIP", exact: true });
  await header.getByRole("link", { name: "Подготовка ZIP", exact: true }).press("Enter");
  await page.waitForURL(base + "/#prepare-zip");
  await check(page, "home", "prepare");
  await expect.poll(async () => (await prepare.boundingBox())!.y).toBeGreaterThanOrEqual(56);
  expect((await prepare.boundingBox())!.y).toBeLessThan(580);
  expect(await page.locator("#capabilities .lang-matrix-item").allTextContents()).toEqual(IZNAN_LANGUAGES);
  expect(await page.locator("#prepare-zip h3").allTextContents()).toEqual([
    "Собери ZIP из корня",
    "Что оставить снаружи",
    "Что проверить после импорта",
  ]);
  expect(await page.locator(".zip-files[data-zip-side='archive'] code").allTextContents())
    .toEqual((await page.locator(".zip-files[data-zip-side='project'] code").allTextContents()).filter((item) => item !== ".git/"));
  for (const width of [320, 390, 900, 901]) {
    await page.setViewportSize({ width, height: 844 });
    await prepare.scrollIntoViewIfNeeded();
    expect(await prepare.isVisible()).toBe(true);
    expect(await header.getByRole("link", { name: "Подготовка ZIP", exact: true }).isVisible()).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const bounds of await page.locator(".method-head").evaluateAll((heads) => heads.map((head) => {
      const { left, right } = head.getBoundingClientRect();
      return { x: (left + right) / 2, align: getComputedStyle(head).textAlign };
    }))) {
      expect(bounds.x).toBeCloseTo(width / 2, 1);
      expect(bounds.align).toBe("center");
    }
    const [stepsCol, proofCol] = await page.locator(".method-bento").evaluate((grid) =>
      Array.from(grid.children, (element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return { top, bottom };
      }));
    if (width > 900) {
      expect(stepsCol.top).toBeCloseTo(proofCol.top);
    } else {
      expect(proofCol.top).toBeGreaterThan(stepsCol.bottom);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(base);
  expect(await projectsButton(page).count()).toBe(1);
  const input = page.locator("#archive");
  await input.setInputFiles({ name: "broken.zip", mimeType: "application/zip", buffer: Buffer.from("Not a ZIP") });
  await check(page, "home", "selected");
  await page.evaluate(() => { location.hash = "upload-archive"; });
  await input.and(page.locator(":focus")).waitFor();
  await page.evaluate(() => { location.hash = "preview"; });
  await page.goBack();
  await input.and(page.locator(":focus")).waitFor();
  expect(await input.evaluate((element: HTMLInputElement) => element.files?.[0]?.name)).toBe("broken.zip");

  const submit = page.locator(".console-submit");
  await holdStorageFailure(page, "getAll", async () => {
    await projectsButton(page).press("Enter");
    await page.locator('#saved[aria-disabled="true"]').waitFor();
    expect(await submit.isDisabled()).toBe(true);
    await submit.evaluate((button: HTMLButtonElement) => button.form!.requestSubmit());
  }, "Тестовая ошибка списка", "summaries");
  const projectsError = page.locator("#projects-error");
  await projectsError.waitFor();
  await projectsButton(page).and(page.locator(":focus")).waitFor();
  expect(await input.getAttribute("aria-invalid")).toBeNull();
  await page.setViewportSize({ width: 320, height: 844 });
  await check(page, "home", "projects-error");
  const [errorBounds, headerBounds] = await Promise.all([projectsError.boundingBox(), header.boundingBox()]);
  expect(errorBounds!.y).toBeGreaterThanOrEqual(headerBounds!.y + headerBounds!.height);
  await page.setViewportSize({ width: 1280, height: 900 });

  await holdStorageFailure(page, "getAll", async () => {
    await formProjectsButton(page).press("Enter");
    expect(await projectsButton(page).isDisabled()).toBe(true);
    await projectsButton(page).dispatchEvent("click");
  }, "Тестовая ошибка у загрузки", "summaries");
  await page.locator("#projects-upload-error").waitFor();
  await check(page, "home", "projects-upload-error");
  await formProjectsButton(page).and(page.locator(":focus")).waitFor();
  expect(await projectsError.count()).toBe(0);

  await holdArchiveWorker(page, async () => {
    await submit.press("Enter");
    await check(page, "home", "uploading");
    expect(await projectsButton(page).isDisabled()).toBe(true);
    await projectsButton(page).dispatchEvent("click");
    await submit.evaluate((button: HTMLButtonElement) => button.form!.requestSubmit());
  });
  await check(page, "home", "error");
  await page.getByRole("button", { name: "Очистить" }).click();
  await page.goto(base);
  const first = await emptyWorkspace(base, page, check);
  const ids = [first];
  await publicProjects(base, page, check, 1, first);
  for (const [index, name] of fixtureNames.slice(1).entries()) {
    ids.push(await importProject(page, base, name, readFileSync(join(root, "tests/fixtures/valid.zip"))));
    const count = index + 2;
    if ([2, 5, 6].includes(count)) {
      const current = count === 6 ? ids[2] : first;
      await page.goto(base + "/projects/" + current);
      await expect.poll(() => page.evaluate(() => localStorage.getItem("iznan.recent-project"))).toBe(current);
      await publicProjects(base, page, check, count, current);
    }
  }
  return ids;
}

async function landingMotion(base: string, page: Page, check: Check) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "/#preview");
  await page.mouse.move(0, 0);
  const map = page.locator("#preview");
  const activeTab = map.locator(".preview-tab[aria-pressed=true]");
  const source = map.locator(".preview-inspector-panel .preview-code-row.is-focus");
  expect(await activeTab.locator(".preview-tab-title").textContent()).toBe("Импорты модулей");
  expect(await source.textContent()).toContain('import { extractFiles } from "./extract.js";');
  await expect.poll(() => map.getAttribute("data-cycling")).toBe("true");
  await check(page, "home", "motion-preview");
  // Hovering must NOT pause the auto-cycle; only explicit click pauses it.
  await map.locator(".preview-frame").hover();
  expect(await map.getAttribute("data-cycling")).toBe("true");
  const scenarioHeights: number[] = [];
  scenarioHeights.push((await map.locator(".preview-split").boundingBox())!.height);
  await map.locator(".preview-scenarios").getByRole("button", { name: /Схема SQLite/u }).click();
  expect(await activeTab.locator(".preview-tab-title").textContent()).toBe("Схема SQLite");
  expect(await map.getAttribute("data-cycling")).toBeNull();
  expect(await map.locator(".preview-tab-progress").getAttribute("data-static")).toBe("true");
  scenarioHeights.push((await map.locator(".preview-split").boundingBox())!.height);
  await map.locator(".preview-scenarios").getByRole("button", { name: /Хранилище и экспорт/u }).click();
  scenarioHeights.push((await map.locator(".preview-split").boundingBox())!.height);
  expect(Math.max(...scenarioHeights) - Math.min(...scenarioHeights)).toBeLessThan(1);

  await page.goto(base + "/#capabilities");
  await page.mouse.move(0, 0);
  const method = page.locator("#capabilities .method-bento");
  const activeStep = method.locator(".method-step[aria-pressed=true]");
  const proofLine = method.locator(".method-proof-code .is-focus");
  expect(await activeStep.locator(".method-step-title").textContent()).toBe("Чтение ZIP и фильтр шума");
  expect(await proofLine.textContent()).toContain('parts.some((part) => [".git"');
  await expect.poll(() => method.getAttribute("data-cycling")).toBe("true");
  await check(page, "home", "motion-method");
  // Hovering must NOT pause the method auto-cycle.
  await method.locator(".method-proof").hover();
  expect(await method.getAttribute("data-cycling")).toBe("true");
  const methodHeights: number[] = [];
  for (const title of [/Чтение ZIP/u, /AST 17 языков/u, /Точные связи/u, /Снимок в браузере/u]) {
    await method.getByRole("button", { name: title }).click();
    const leftBox = (await method.locator(".method-steps").boundingBox())!;
    const rightBox = (await method.locator(".method-proof").boundingBox())!;
    expect(Math.abs(leftBox.height - rightBox.height)).toBeLessThan(1);
    const codeOverflow = await method.locator(".method-proof-code").evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(codeOverflow).toBeLessThanOrEqual(1);
    methodHeights.push(rightBox.height);
  }
  expect(Math.max(...methodHeights) - Math.min(...methodHeights)).toBeLessThan(1);
  expect(await method.getAttribute("data-cycling")).toBeNull();
  expect(await proofLine.textContent()).toContain("formatProjectMarkdown(project)");

  await page.goto(base + "/#prepare-zip");
  const zip = page.locator("#prepare-zip");
  const zipFigure = zip.locator(".zip-figure");
  await zipFigure.scrollIntoViewIfNeeded();
  await expect.poll(() => zipFigure.getAttribute("data-revealed")).toBe("true");
  await check(page, "home", "motion-zip");
  const ruleBoxes = await zip.locator(".zip-rule").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(Math.max(...ruleBoxes.map((b) => b.bottom)) - Math.min(...ruleBoxes.map((b) => b.bottom))).toBeLessThan(1);
  const exampleBoxes = await zip.locator(".zip-rule-example").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(Math.max(...exampleBoxes.map((b) => b.height)) - Math.min(...exampleBoxes.map((b) => b.height))).toBeLessThan(1);
  expect(Math.max(...exampleBoxes.map((b) => b.top)) - Math.min(...exampleBoxes.map((b) => b.top))).toBeLessThan(1);
  const treeBoxes = await zip.locator(".zip-tree").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(Math.abs(treeBoxes[0].height - treeBoxes[1].height)).toBeLessThan(1);
  const archiveFiles = zip.locator(".zip-files[data-zip-side='archive'] .zip-file");
  expect(await zip.getByRole("button").count()).toBe(0);
  await expect.poll(() => archiveFiles.evaluateAll((nodes) => nodes.every((node) => Number(getComputedStyle(node).opacity) === 1))).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => archiveFiles.evaluateAll((nodes) => nodes.every((node) => Number(getComputedStyle(node).opacity) === 1))).toBe(true);
}

async function reference(base: string, page: Page, check: Check) {
  await page.goto(`${base}/design-system`);
  await check(page, "reference", "initial");
  await check(page, "reference", "catalog");
  await check(page, "reference", "appearance");
  expect(await page.locator(".ds-space-item").count()).toBe(7);
  expect(await page.locator(".ds-radius-shape").count()).toBe(1);
  expect(await page.locator("#ds-palette .ds-swatch-grid").first().locator(".ds-swatch-btn").count()).toBe(8);
  expect(await page.locator("#ds-controls .ds-control-item").count()).toBe(8);
  const pairBlocks = await page.locator("#ds-sizes .ds-swatch-pair > .ds-subblock").evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect()),
  );
  expect(pairBlocks).toHaveLength(2);
  expect(Math.abs(pairBlocks[0].top - pairBlocks[1].top)).toBeLessThan(1);
  expect(pairBlocks[1].left).toBeGreaterThan(pairBlocks[0].right);
  const toggleIcon = await page.locator(".theme-toggle svg").boundingBox();
  expect(Math.round(toggleIcon!.width)).toBe(16);
  expect(Math.round(toggleIcon!.height)).toBe(16);
  const projectsBtn = page.locator("header button.header-icon-action[aria-label='Проекты']");
  await projectsBtn.waitFor();
  const projectsIcon = await projectsBtn.locator("svg").boundingBox();
  expect(Math.round(projectsIcon!.width)).toBe(16);
  expect(Math.round(projectsIcon!.height)).toBe(16);
  expect(await page.locator("#ds-catalog dt").count()).toBe(Object.keys(contract.roles).length);
  const mismatchedSwatches = await page.locator(".ds-swatch-fill").evaluateAll((swatches) => {
    const theme = document.documentElement.dataset.theme;
    const probe = document.createElement("span");
    probe.hidden = true;
    document.documentElement.append(probe);
    function expectedColor(button: HTMLButtonElement | null | undefined) {
      const hex = button?.title.match(/#[a-f\d]{6}$/iu)?.[0];
      if (!hex) return undefined;
      probe.style.color = hex;
      return getComputedStyle(probe).color;
    }
    const mismatches = swatches.flatMap((swatch, index) => {
      const button = swatch.closest("button");
      const tone = swatch.closest(".ds-tone-item");
      const values = tone?.querySelectorAll<HTMLButtonElement>(`[data-swatch-theme="${theme}"] button`);
      const style = getComputedStyle(swatch);
      const background = expectedColor(button ?? values?.[0]);
      const foreground = expectedColor(values?.[1]);
      return style.backgroundColor !== background || (tone && style.color !== foreground) ? [index + 1] : [];
    });
    probe.remove();
    return mismatches;
  });
  expect(mismatchedSwatches, "Образцы палитры расходятся со значениями в подписи").toEqual([]);
  const example = page.getByRole("group", { name: "Образец инструментов карты" });
  await example.getByRole("button", { name: "Охват", exact: true }).press("Tab");
  await expectFocusLine(example.locator("button:focus-visible"));
  await check(page, "reference", "focus");
  const sample = page.getByRole("combobox", { name: "Образец списка" });
  if (await sample.evaluate((element) => getComputedStyle(element).appearance === "base-select")) {
    await sample.click();
    await expect.poll(() => sample.evaluate((element) => element.matches(":open"))).toBe(true);
    expect(await sample.evaluate((element) => {
      const option = element.querySelector("option:checked")!;
      const probe = document.createElement("span");
      probe.style.background = "var(--surface-selected)";
      document.body.append(probe);
      const same = getComputedStyle(option).backgroundColor === getComputedStyle(probe).backgroundColor;
      probe.remove();
      return same;
    })).toBe(true);
    await sample.press("Escape");
  }
  await check(page, "reference", "prepare-link");
  await page.getByRole("link", { name: "Подготовка ZIP", exact: true }).press("Enter");
  await page.waitForURL(base + "/#prepare-zip");
  await expect.poll(async () => (await page.getByRole("heading", { name: "Подготовка ZIP", exact: true }).boundingBox())!.y).toBeGreaterThanOrEqual(56);
}

async function cameras(page: Page, check: Check) {
  const scope = page.url();
  await expectCanvasGrid(page.locator(".flow"));
  const narrowWidth = Number.parseInt(tokens.breakpoints.sm, 10);
  const mobileWidth = Number.parseInt(tokens.breakpoints.md, 10);
  for (const width of [narrowWidth, narrowWidth + 1, compactMapWidth, compactMapWidth + 1, mobileWidth, mobileWidth + 1]) {
    await page.setViewportSize({ width, height: 900 });
    const compact = width <= compactMapWidth;
    await expect.poll(() => miniButton(page).isVisible()).toBe(!compact);
    await expect.poll(() => page.locator(".react-flow__node").first().evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.width, style.height];
    })).toEqual([tokens.layout[compact ? "map-node-compact-width" : "map-node-width"], tokens.layout["map-node-height"]]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await check(page, "workspace", "minimap-breakpoints");
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await miniButton(page).press("Enter");
  const mini = page.locator(".react-flow__minimap-svg");
  await mini.waitFor();
  await check(page, "workspace", "minimap");
  const transform = () => page.locator(".react-flow__viewport").evaluate((node) => getComputedStyle(node).transform);
  const zoom = () => page.locator(".zoom-bar-value").innerText();
  const toolPosition = () => page.locator("#ws-map .canvas-tools").boundingBox();
  const initialToolPosition = await toolPosition();
  const before = await transform();
  const initialZoom = await zoom();
  const currentProof = async () => ({
    url: page.url(),
    inspected: await page.locator(".react-flow__edge.is-inspected").getAttribute("data-id"),
    path: await page.locator(".code-path-badge").getAttribute("title"),
    lines: await code(page).locator(".is-evidence-focus").allTextContents(),
  });
  const proof = await currentProof();
  expect(proof.lines.length).toBeGreaterThan(0);
  const box = await mini.boundingBox();
  expect(box).toBeTruthy();
  await mini.click({ position: { x: 25, y: 30 } });
  await expect.poll(transform).not.toBe(before);
  expect(await zoom()).toBe(initialZoom);
  expect(await currentProof()).toEqual(proof);
  const afterClick = await transform();
  await page.mouse.move(box!.x + 70, box!.y + 40);
  await page.mouse.down();
  await page.mouse.move(box!.x + 105, box!.y + 55, { steps: 6 });
  await page.mouse.up();
  await expect.poll(transform).not.toBe(afterClick);
  expect(await zoom()).toBe(initialZoom);
  expect(await currentProof()).toEqual(proof);
  await page.getByRole("button", { name: "Приблизить", exact: true }).press("Enter");
  await expect.poll(zoom).not.toBe(initialZoom);
  const beforeFit = await transform();
  const fit = page.getByRole("button", { name: "Вся карта", exact: true });
  expect(await fit.getByText("Вся карта", { exact: true }).isVisible()).toBe(false);
  await fit.press("Enter");
  await expect.poll(transform).not.toBe(beforeFit);
  expect(page.url()).toBe(scope);
  expect(await currentProof()).toEqual(proof);
  expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  expect(await toolPosition()).toEqual(initialToolPosition);
}

async function checkMapOverlays(page: Page) {
  const sidebar = page.locator("#ws-sidebar");
  const inspector = page.locator("#ws-inspector");
  const toolbar = page.locator("#ws-map > .canvas-tools");
  const header = page.locator(".canvas-topbar");
  const brand = header.locator(".float-brand-link");
  const pane = page.locator("#ws-map");
  const tools = ["Проводник", "Охват", "Найти путь по связям"];
  for (const width of [901, 1280, 1918]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of tools) {
      const trigger = toolbar.getByRole("button", { name, exact: true });
      await trigger.press("Enter");
      await sidebar.waitFor();
      await expect.poll(async () => {
        const [top, logo, strip, drawer, canvas] = await Promise.all(
          [header, brand, toolbar, sidebar, pane].map((element) => element.boundingBox()),
        );
        return !!(top && logo && strip && drawer && canvas &&
          strip.x === logo.x && strip.y > top.y + top.height && drawer.y > strip.y + strip.height &&
          strip.x >= canvas.x && strip.y + strip.height <= canvas.y + canvas.height);
      }).toBe(true);
      await sidebar.getByRole("button", { name: "Скрыть левую панель" }).press("Enter");
      expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true);
    }
  }
  const explorer = toolbar.getByRole("button", { name: "Проводник", exact: true });
  await explorer.press("Enter");
  await inspector.waitFor();
  for (const [width, height] of [[1280, 900], [901, 580]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => {
      const [canvas, ...overlays] = await Promise.all(
        [pane, header, toolbar, sidebar, inspector].map((element) => element.boundingBox()),
      );
      if (!canvas || overlays.some((overlay) => !overlay)) return false;
      const endpoints = await Promise.all(["file0.js", "file1.js"].map((name) => graphNode(page, name).boundingBox()));
      return endpoints.every((node) => node && node.x >= canvas.x && node.y >= canvas.y &&
        node.x + node.width <= canvas.x + canvas.width + 1 && node.y + node.height <= canvas.y + canvas.height + 1 &&
        overlays.every((overlay) => !overlay || node.x + node.width <= overlay.x + 1 ||
          node.x >= overlay.x + overlay.width - 1 || node.y + node.height <= overlay.y + 1 ||
          node.y >= overlay.y + overlay.height - 1));
    }).toBe(true);
  }
  await explorer.focus();
  await page.setViewportSize({ width: 900, height: 700 });
  const tabs = page.getByRole("tablist", { name: "Разделы рабочей области" });
  await expect.poll(() => tabs.getByRole("tab", { name: "Карта", exact: true }).evaluate((tab) => tab === document.activeElement)).toBe(true);
  await tabs.getByRole("tab", { name: "Проводник", exact: true }).press("Enter");
  await sidebar.waitFor();
  await pane.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 901, height: 700 });
  await toolbar.waitFor();
  await expect.poll(() => page.locator("#main-content").evaluate((main) => main === document.activeElement)).toBe(true);
  await sidebar.getByRole("button", { name: "Скрыть левую панель" }).press("Enter");
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function expectAboveToolbar(page: Page, selector: string) {
  expect(await page.locator(selector).evaluate((menu) => {
    const toolbar = document.querySelector("#ws-map .canvas-tools")!.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    const left = Math.max(bounds.left, toolbar.left);
    const right = Math.min(bounds.right, toolbar.right);
    const top = Math.max(bounds.top, toolbar.top);
    const bottom = Math.min(bounds.bottom, toolbar.bottom);
    return right > left && bottom > top && menu.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  }), selector).toBe(true);
}

async function workspace(base: string, page: Page, check: Check, ids: string[]) {
  const project = `${base}/projects/${ids[0]}`;
  const folder = (path: string) => `${project}?scope=${encodeURIComponent(`group:group:workspace${path ? `/${path}` : ""}`)}`;
  await page.addInitScript(() => {
    const markdownUrls = new Set<string>();
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (value) => {
      const url = createObjectURL(value);
      if (value instanceof Blob && value.type.startsWith("text/markdown")) {
        markdownUrls.add(url);
        document.documentElement.dataset.markdownUrl = "created";
      }
      return url;
    };
    URL.revokeObjectURL = (url) => {
      revokeObjectURL(url);
      if (markdownUrls.delete(url)) document.documentElement.dataset.markdownUrl = "revoked";
    };
  });
  await page.goto(project + "?scope=overview");
  await check(page, "workspace", "overview");
  expect(await page.locator(".react-flow__attribution").count()).toBe(0);
  await check(page, "workspace", "tools");
  expect(await page.locator(".canvas-topbar .canvas-tools").count()).toBe(0);
  expect(await page.locator("#ws-map .canvas-tools").count()).toBe(1);
  expect(await page.locator(".float-brand-link").getAttribute("href")).toBe("/");
  const markdownUrlState = () => page.locator("html").getAttribute("data-markdown-url");
  expect(await markdownUrlState()).toBeNull();
  const topExport = page.locator(".float-actions").getByRole("button", { name: "Скачать .md", exact: true });
  await topExport.focus();
  await expectFocusLine(topExport);
  const [topDownload] = await Promise.all([page.waitForEvent("download"), topExport.press("Enter")]);
  expect(topDownload.suggestedFilename()).toMatch(/-map\.md$/u);
  const downloadedFile = await topDownload.path();
  const markdown = readFileSync(downloadedFile!, "utf8");
  expect(markdown).toContain("Корень архива: `workspace/`");
  expect(markdown).toContain("`web/index.html:1` → `web/main.js` (loads)");
  await expect.poll(markdownUrlState).toBe("revoked");
  await page.locator(".float-brand-link").hover();
  await check(page, "workspace", "brand-hover");
  await page.locator(".float-project-switch").hover();
  await check(page, "workspace", "switch-hover");
  expect(await page.locator('.flow-node-box[data-tone="group"]').count()).toBeGreaterThan(0);
  await page.goto(folder(""));
  await check(page, "workspace", "folder");
  expect(await page.locator(".scope-path summary").filter({ visible: true }).count()).toBe(0);
  for (const tone of ["file", "storage"]) {
    await page.locator(`.flow-node-box[data-tone="${tone}"]`).first().waitFor();
  }
  const legendText = await page.locator(".float-legend").innerText();
  expect(legendText).toContain("Файл");
  expect(legendText).toContain("БД");
  expect(legendText).not.toContain("HTTP");

  await page.getByRole("button", { name: "Сводка", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "Сводка снимка" }).waitFor();
  await check(page, "workspace", "summary");
  const snapshot = page.locator(".summary-snapshot");
  expect(await snapshot.locator("dt").allTextContents()).toEqual(["Снимок проекта", "Дата импорта", "SHA-256 архива"]);
  const [snapshotId, importDate, archiveHash] = await snapshot.locator("dd").allTextContents();
  expect(snapshotId).toMatch(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu);
  expect(importDate?.trim()).toBeTruthy();
  expect(archiveHash).toMatch(/^[a-f\d]{64}$/iu);
  expect(await page.locator("#ws-inspector").getByRole("button", { name: /Скачать/u }).count()).toBe(0);
  const deleteTrigger = page.getByRole("button", { name: "Удалить проект…", exact: true });
  await deleteTrigger.press("Enter");
  const deleteCancel = page.getByRole("button", { name: "Отмена", exact: true });
  await deleteCancel.and(page.locator(":focus")).waitFor();
  await deleteCancel.press("Enter");
  await deleteTrigger.and(page.locator(":focus")).waitFor();
  await page.getByRole("button", { name: "Скрыть панель исходников" }).press("Enter");
  const tools = page.getByRole("navigation", { name: "Инструменты карты" });
  const explorer = tools.getByRole("button", { name: "Проводник", exact: true });
  await explorer.press("Enter");
  await check(page, "workspace", "explorer");
  await page.locator(".explorer-group-btn").filter({ visible: true }).first().hover();
  await check(page, "workspace", "explorer-hover");
  const groupToggle = page.getByRole("button", { name: "Раскрыть папку ten", exact: true });
  const nestedFile = page.locator(`#ws-sidebar .explorer-file-btn[title="${proofPath}"]`);
  await nestedFile.waitFor({ state: "detached" });
  await groupToggle.press("Enter");
  await nestedFile.waitFor({ state: "visible" });
  await check(page, "workspace", "explorer-files");
  await page.getByRole("button", { name: "Свернуть папку ten", exact: true }).press("Enter");
  await nestedFile.waitFor({ state: "detached" });
  await explorer.press("Enter");
  await page.locator("#ws-sidebar").waitFor({ state: "hidden" });
  await check(page, "workspace", "explorer-closed");
  await tools.getByRole("button", { name: "Охват", exact: true }).press("Enter");
  await check(page, "workspace", "coverage");
  await page.getByText("Внешние зависимости", { exact: true }).click();
  await page.getByRole("button", { name: "json", exact: true }).press("Enter");
  await expect.poll(() => code(page).locator(".code-row.is-evidence-focus").textContent()).toContain("import json");
  await page.getByRole("button", { name: "Скрыть панель исходников" }).press("Enter");
  const trace = tools.getByRole("button", { name: "Найти путь по связям", exact: true });
  await trace.press("Enter");
  await page.getByRole("searchbox", { name: "Имя или путь (откуда)" }).click();
  await check(page, "workspace", "trace");
  await page.getByRole("combobox", { name: "Откуда — узел", exact: true }).selectOption(`file:${proofPath}`);
  await page.getByRole("combobox", { name: "Куда — узел", exact: true }).selectOption("file:workspace/ten/file2.js");
  await page.locator("#panel-trace").getByRole("button", { name: "Найти путь", exact: true }).press("Enter");
  await check(page, "workspace", "trace-result");
  const steps = page.getByRole("list", { name: "Шаги найденного пути" }).getByRole("button");
  expect(await steps.count()).toBe(2);
  expect(await steps.first().getAttribute("aria-current")).toBeNull();
  await steps.first().press("Enter");
  expect(await steps.first().getAttribute("aria-current")).toBe("step");
  await check(page, "workspace", "trace-selected");
  await page.locator(".react-flow__edge.is-inspected").press("Enter");
  expect(await steps.first().getAttribute("aria-current")).toBeNull();
  const relations = page.locator("#ws-inspector").getByRole("combobox", { name: /^Связь \(/u });
  const action = (await steps.first().innerText()).split(" · ").at(-1);
  const options = await relations.locator("option").evaluateAll((items: HTMLOptionElement[]) =>
    items.map(({ value, text }) => ({ value, text })));
  const onPath = options.find(({ text }) => text.includes(` · ${action}`));
  const offPath = options.find(({ value }) => value !== onPath?.value);
  expect(onPath).toBeDefined();
  expect(offPath).toBeDefined();
  await relations.selectOption(offPath!.value);
  expect(await steps.first().getAttribute("aria-current")).toBeNull();
  await relations.selectOption(onPath!.value);
  expect(await steps.first().getAttribute("aria-current")).toBe("step");
  await steps.last().press("Enter");
  expect(await steps.first().getAttribute("aria-current")).toBeNull();
  expect(await steps.last().getAttribute("aria-current")).toBe("step");
  await page.locator(".react-flow__edge.is-inspected").press("Enter");
  expect(await steps.last().getAttribute("aria-current")).toBe("step");
  await page.getByRole("button", { name: "Скрыть панель исходников" }).press("Enter");
  await trace.press("Enter");

  const switcher = page.getByRole("button", { name: /Сменить проект, текущий проект/ });
  const projectPicker = page.getByRole("navigation", { name: "Проекты", exact: true });
  const search = page.getByRole("button", { name: "Найти файл или символ" });
  await switcher.press("Enter");
  await check(page, "workspace", "projects");
  expect(page.url()).toBe(folder("ten"));
  expect(await page.locator("dialog[open]").count()).toBe(0);
  const [triggerBounds, pickerBounds] = await Promise.all([switcher.boundingBox(), projectPicker.boundingBox()]);
  expect(Math.abs(triggerBounds!.x - pickerBounds!.x)).toBeLessThan(2);
  expect(pickerBounds!.y).toBeGreaterThanOrEqual(triggerBounds!.y + triggerBounds!.height);
  await expectAboveToolbar(page, "#workspace-projects");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    projectPicker.getByRole("button", { name: "Загрузить ZIP", exact: true }).press("Enter"),
  ]);
  await chooser.setFiles({ name: "another.zip", mimeType: "application/zip", buffer: designUiZip });
  await check(page, "workspace", "projects-upload");
  expect(page.url()).toBe(folder("ten"));
  await projectPicker.getByRole("button", { name: "Отменить" }).press("Enter");
  await projectPicker.waitFor({ state: "hidden" });
  expect(page.url()).toBe(folder("ten"));
  expect(await switcher.evaluate((node) => node === document.activeElement)).toBe(true);
  await switcher.press("Enter");
  expect(await projectPicker.getByRole("button", { name: "Построить карту" }).count()).toBe(0);
  await projectPicker.getByRole("textbox").press("Escape");
  await projectPicker.waitFor({ state: "hidden" });
  expect(await switcher.evaluate((node) => node === document.activeElement)).toBe(true);
  await switcher.press("Enter");
  await search.click();
  await projectPicker.waitFor({ state: "hidden" });
  await page.getByRole("combobox", { name: "Поиск по проекту" }).press("Escape");
  await search.and(page.locator(":focus")).waitFor();
  await switcher.press("Enter");
  await projectPicker.locator(`a[href="/projects/${ids[1]}"]`).press("Enter");
  await page.waitForURL(`${base}/projects/${ids[1]}`);
  await page.goBack();
  await page.waitForURL(folder("ten"));
  await projectPicker.waitFor({ state: "hidden" });
  await page.goForward();
  await page.waitForURL(`${base}/projects/${ids[1]}`);
  await page.goBack();
  await page.waitForURL(folder("ten"));
  const navigateParent = page.locator(".float-breadcrumbs").getByRole("button", { name: /К папке workspace|workspace/u });
  await navigateParent.press("Enter");
  await page.waitForURL(folder(""));
  await page.goBack();
  await page.waitForURL(folder("ten"));

  const query = page.getByRole("combobox", { name: "Поиск по проекту" });
  expect(await search.textContent()).toContain("Найти");
  expect(await search.getAttribute("aria-keyshortcuts")).toBe("Control+K Meta+K");
  await search.focus();
  await page.keyboard.press("Control+k");
  await query.fill("not-in-archive");
  await page.getByText(/Совпадений по запросу/).waitFor();
  await check(page, "workspace", "search-empty");
  await query.fill(proofPath);
  await check(page, "workspace", "search");
  await query.press("Escape");
  await query.waitFor({ state: "hidden" });
  await search.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Meta+k");
  await query.waitFor();
  await query.press("Escape");
  await query.waitFor({ state: "hidden" });
  await search.and(page.locator(":focus")).waitFor();

  const longFolder = "длинная-папка-".repeat(7) + "files";
  await page.setViewportSize({ width: 901, height: 700 });
  await page.goto(folder(`core/deep/layer/${longFolder}`));
  const currentFolder = page.locator(".float-breadcrumbs .scope-path summary");
  expect(await currentFolder.textContent()).toBe(longFolder);
  expect(await currentFolder.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  const bounds = await Promise.all([
    currentFolder.boundingBox(),
    page.locator(".float-actions").boundingBox(),
  ]);
  expect(bounds[0]!.width).toBeGreaterThan(55);
  expect(bounds[0]!.x + bounds[0]!.width, JSON.stringify(bounds)).toBeLessThan(bounds[1]!.x);
  expect(bounds[1]!.x + bounds[1]!.width).toBeLessThan(901);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(folder("core/deep/layer"));
  const path = page.locator(".scope-path summary").filter({ visible: true });
  await check(page, "workspace", "path-closed");
  await path.hover();
  await check(page, "workspace", "path-hover");
  await path.press("Enter");
  await check(page, "workspace", "path");
  await expectAboveToolbar(page, ".float-breadcrumbs .scope-path[open] .scope-path-list");
  await path.press("Escape");
  await check(page, "workspace", "path-focus");
  await expectFocusLine(path);
  expect(await page.locator(".scope-path[open]").count()).toBe(0);
  await page.goto(folder("many"));
  const isolated = page.getByRole("button", { name: "Узлы без связей", exact: true });
  await isolated.click();
  await check(page, "workspace", "isolated");
  await expect.poll(() => page.locator(".flow-node-box").count()).toBe(13);
  const isolatedBoxes = await page.locator(".flow-node-box").evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    }),
  );
  for (let i = 0; i < isolatedBoxes.length; i++) {
    for (let j = i + 1; j < isolatedBoxes.length; j++) {
      const a = isolatedBoxes[i];
      const b = isolatedBoxes[j];
      const overlaps = a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
      expect(overlaps, `узлы ${i} и ${j} пересеклись`).toBe(false);
    }
  }

  await page.goto(folder("nine"));
  await expect.poll(() => page.locator(".flow-node-box").count()).toBe(9);
  for (const width of [compactMapWidth, compactMapWidth + 1, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await miniButton(page).count()).toBe(0);
  }
  await page.goto(folder("ten"));
  await expect.poll(() => page.locator(".flow-node-box").count()).toBe(10);
  const pane = page.locator(".react-flow__pane");
  expect(await pane.evaluate((element) => getComputedStyle(element, "::before").cursor)).toBe("default");
  const graphEdge = page.locator(".react-flow__edge").first();
  const edgePill = graphEdge.locator(".react-flow__edge-textbg");
  const radius = String(Number.parseFloat(tokens.radius.base));
  expect(await edgePill.getAttribute("rx")).toBe(radius);
  expect(await edgePill.getAttribute("ry")).toBe(radius);
  const edgeStroke = graphEdge.locator(".react-flow__edge-path");
  expect(await edgeStroke.evaluate((path) => getComputedStyle(path).strokeWidth)).toBe(tokens.control["graph-edge"]);
  const hovered = graphNode(page, "file0.js");
  await page.locator(".float-brand-link").hover();
  const graphChanges = await page.locator(".canvas-flow").evaluateHandle((flow) => {
    let nodeHidden = false;
    let edgesRemoved = false;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes" && record.target instanceof HTMLElement &&
          record.target.matches(".react-flow__node")) {
          nodeHidden ||= record.target.style.visibility === "hidden" ||
            (record.oldValue?.includes("visibility: hidden") ?? false);
        }
        for (const removed of record.removedNodes) {
          if (removed instanceof Element &&
            (removed.matches(".react-flow__edge") || removed.querySelector(".react-flow__edge"))) edgesRemoved = true;
        }
      }
    });
    observer.observe(flow, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style"],
      attributeOldValue: true,
    });
    return { stop() { observer.disconnect(); return { nodeHidden, edgesRemoved }; } };
  });
  try {
    await hovered.hover();
    await check(page, "workspace", "graph-hover");
    expect(await hovered.locator("[data-hover-dimmed]").count()).toBe(0);
    await page.locator(".float-brand-link").hover();
    await expect.poll(() => page.locator(".flow [data-hover-dimmed]").count()).toBe(0);
    expect(await graphChanges.evaluate((probe) => probe.stop())).toEqual({ nodeHidden: false, edgesRemoved: false });
  } finally {
    await graphChanges.evaluate((probe) => probe.stop());
    await graphChanges.dispose();
  }
  await graphEdge.focus();
  expect(await edgeStroke.evaluate((path) => getComputedStyle(path).strokeWidth)).toBe(`${Number.parseFloat(tokens.control.stroke) * 2}px`);
  await graphEdge.press("Enter");
  await check(page, "workspace", "edge");
  await expectFocusLine(page.locator("#ws-inspector h2:focus-visible"));
  await cameras(page, check);
  await checkMapOverlays(page);

  await graphNode(page, "file0.js").press("Enter");
  await check(page, "workspace", "file");
  await code(page).locator(".code-row").nth(2).hover();
  await check(page, "workspace", "code-hover");
  const wrap = page.getByRole("button", { name: "Перенос строк" });
  await wrap.hover();
  await check(page, "workspace", "wrap");
  const longLine = code(page).locator(".code-line").filter({ hasText: /длинная строка/u });
  const wrappedBounds = await longLine.boundingBox();
  expect(await longLine.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe("pre-wrap");
  await wrap.press("Enter");
  await check(page, "workspace", "nowrap");
  expect(await longLine.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe("pre");
  expect(wrappedBounds!.height).toBeGreaterThan((await longLine.boundingBox())!.height);
  const firstPage = await page.locator(".code-page-label").innerText();
  await page.getByRole("button", { name: "Далее →" }).press("Enter");
  await check(page, "workspace", "next-page");
  expect(await page.locator(".code-page-label").innerText()).not.toBe(firstPage);
  await page.locator('.flow-node-box[data-tone="code"]').first().waitFor();
  await graphNode(page, "run").press("Enter");
  await check(page, "workspace", "symbol");
  const activeNode = page.locator(".react-flow__node").first();
  expect(await activeNode.evaluate((element) => getComputedStyle(element).cursor)).toBe("pointer");
  const activeNodeBox = await activeNode.boundingBox();
  await page.mouse.move(activeNodeBox!.x + activeNodeBox!.width / 2, activeNodeBox!.y + activeNodeBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(activeNodeBox!.x + activeNodeBox!.width / 2 + 2, activeNodeBox!.y + activeNodeBox!.height / 2 + 2);
  expect(await pane.evaluate((element) => element.classList.contains("dragging"))).toBe(false);
  await page.mouse.up();
  const paneBox = await pane.boundingBox();
  const panStartX = paneBox!.x + 140;
  const panStartY = paneBox!.y + paneBox!.height - 140;
  await page.mouse.move(panStartX, panStartY);
  await page.mouse.down();
  await page.mouse.move(panStartX + 2, panStartY + 2);
  expect(await pane.evaluate((element) => element.classList.contains("dragging"))).toBe(false);
  expect(await pane.evaluate((element) => getComputedStyle(element, "::before").cursor)).toBe("default");
  await page.mouse.move(panStartX - 24, panStartY - 12, { steps: 4 });
  expect(await pane.evaluate((element) => element.classList.contains("dragging"))).toBe(true);
  expect(await pane.evaluate((element) => getComputedStyle(element, "::before").cursor)).toBe("grabbing");
  await page.mouse.up();
  expect(await pane.evaluate((element) => element.classList.contains("dragging"))).toBe(false);
  expect(await pane.evaluate((element) => getComputedStyle(element, "::before").cursor)).toBe("default");

  await page.goto(folder(""));
  await graphNode(page, "empty.bin").press("Enter");
  await page.locator("#ws-inspector").getByText("Файл не является читаемым UTF-8", { exact: true }).waitFor();
  expect(await code(page).count()).toBe(0);
  await check(page, "workspace", "inspector-empty");

  await page.goto(folder("ten"));
  await page.locator(".react-flow__edge").first().waitFor();
  await holdStorageFailure(page, "get", async () => {
    await page.locator(".react-flow__edge").first().press("Enter");
    await page.getByText("Загружаем источник…", { exact: true }).waitFor();
    await check(page, "workspace", "inspector-loading");
  }, "Тестовая ошибка источника", "sources");
  await check(page, "workspace", "inspector-error");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(folder("ten"));
  await check(page, "workspace", "mobile");
  const mobileTabs = page.getByRole("tablist", { name: "Разделы рабочей области" });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const mobileExport = page.locator(".float-actions").getByRole("button", { name: "Скачать .md", exact: true });
    await mobileExport.waitFor({ state: "visible" });
    const mobileExportBox = await mobileExport.boundingBox();
    expect(mobileExportBox!.x).toBeGreaterThanOrEqual(0);
    expect(mobileExportBox!.x + mobileExportBox!.width).toBeLessThanOrEqual(width);
    expect(await search.innerText()).toBe("Найти");
    const bounds = await search.boundingBox();
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await search.click();
    await query.waitFor();
    await query.press("Escape");
    await mobileTabs.getByRole("tab", { name: "Проводник", exact: true }).press("Enter");
    await page.locator("#ws-sidebar").waitFor();
    await mobileTabs.getByRole("tab", { name: "Код и сводка", exact: true }).press("Enter");
    await page.locator("#ws-inspector").waitFor();
    expect(await page.locator("#ws-inspector").getByRole("button", { name: /Скачать/u }).count()).toBe(0);
    await mobileTabs.getByRole("tab", { name: "Карта", exact: true }).press("Enter");
    await page.locator("#ws-map").waitFor();
  }
  await switcher.press("Enter");
  const mobilePicker = await projectPicker.boundingBox();
  expect(mobilePicker!.x).toBeGreaterThanOrEqual(0);
  expect(mobilePicker!.x + mobilePicker!.width).toBeLessThanOrEqual(390);
  await switcher.press("Escape");
  await projectPicker.waitFor({ state: "hidden" });
  await mobileTabs.getByRole("tab", { name: "Проводник", exact: true }).press("Enter");
  await check(page, "workspace", "mobile-explorer");
  await page.getByRole("tab", { name: "Охват", exact: true }).press("Enter");
  await page.locator("#panel-coverage summary").filter({ hasText: "Внешние зависимости" }).press("Enter");
  await page.getByRole("button", { name: "json", exact: true }).press("Enter");
  expect(await mobileTabs.getByRole("tab", { name: "Код и сводка", exact: true }).getAttribute("aria-selected")).toBe("true");
  expect(await code(page).locator(".code-row.is-evidence-focus").textContent()).toContain("import json");
  await check(page, "workspace", "mobile-inspector");
}

async function withBuiltApp(run: (base: string) => Promise<void>) {
  const dir = mkdtempSync(join(temporaryRoot, "iznan-ui-db-"));
  const processes: ChildProcess[] = [];
  try {
    const server = await launch(dir, processes, root);
    await run(server.base);
  } finally {
    const cleanup = await Promise.allSettled(processes.map(stop));
    if (/^iznan-ui-db-[a-zA-Z0-9]+$/u.test(relative(temporaryRoot, dir)) && dirname(dir) === temporaryRoot) {
      rmSync(dir, { recursive: true, force: true });
    }
    const failed = cleanup.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }
}

for (const theme of ["light", "dark"] as const) {
  it(`Сверяет весь интерфейс в теме ${theme}`, () => withBuiltApp(async (base) => {
    const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", colorScheme: theme });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(4500);
      await page.addInitScript((name) => {
        if (!localStorage.getItem("iznan-theme")) localStorage.setItem("iznan-theme", name);
      }, theme);
      const tracker = coverage();
      await landingMotion(base, page, tracker.check);
      const ids = await home(base, page, tracker.check, theme);
      await reference(base, page, tracker.check);
      await workspace(base, page, tracker.check, ids);
      const legacy = legacyHttpSnapshot();
      await seedProject(page, legacy);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(base + "/projects/" + legacy.project.id + "?scope=" + encodeURIComponent("group:group:legacy"));
      await page.locator('.flow-node-box[data-tone="http"]').filter({ hasText: "client.js" }).waitFor();
      await tracker.check(page, "workspace", "folder");
      await page.getByRole("navigation", { name: "Инструменты карты" }).getByRole("button", { name: "Охват" }).press("Enter");
      await page.getByText("Подтверждённые HTTP-запросы", { exact: true }).click();
      await page.locator("#panel-coverage").getByRole("button", { name: "POST /record" }).press("Enter");
      expect(await code(page).locator(".code-row.is-evidence-focus").first().textContent()).toContain('fetch("/record"');
      for (const [path, state, status] of [
        ["/no-such-screen", "path", 404],
        ["/projects/00000000-0000-4000-8000-000000000001", "project", 200],
      ] as const) {
        expect((await page.goto(base + path))?.status()).toBe(status);
        await tracker.check(page, "missing", state);
        expect(await page.locator(".missing-page-link").getAttribute("href")).toBe("/");
        expect((await page.locator(".site-header").boundingBox())!.height).toBe(56);
        expect(await page.locator(".float-project-switch, .flow-node-box, .summary-snapshot, .code-row").count()).toBe(0);
      }
      tracker.finish();
    } finally {
      await context.close();
    }
  }), 120_000);
}

it("Открывает последний просмотренный проект после Back и сохраняет доступность на сенсорном экране", () => withBuiltApp(async (base) => {
  const chrome = await launchChrome(["--disable-back-forward-cache"]);
  try {
    const context = await chrome.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    const key = "iznan.recent-project";
    await page.addInitScript(() => {
      window.addEventListener("pageshow", ({ persisted }) => { document.documentElement.dataset.restored = String(persisted); });
    });
    const zip = readFileSync(join(root, "tests/fixtures/valid.zip"));
    const a = await importProject(page, base, "A", designUiZip);
    const b = await importProject(page, base, "B", zip);
    const path = (id: string) => base + "/projects/" + id;
    const recent = () => page.evaluate((name) => localStorage.getItem(name), key);
    const setRecent = (id: string) => page.evaluate(({ name, id }) => localStorage.setItem(name, id), { name: key, id });
    const restore = () => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    const projectSwitch = (project: string) => page.getByRole("button", { name: "Сменить проект, текущий проект " + project });
    const focusedInput = page.locator("#archive:focus");
    const wasRestored = () => page.locator("html").getAttribute("data-restored");

    await page.goto(base + "/#upload-archive");
    await focusedInput.waitFor();
    await focusedInput.setInputFiles({ name: "kept.zip", mimeType: "application/zip", buffer: zip });
    await projectsButton(page).click();
    await page.waitForURL(path(b));
    await page.goBack({ waitUntil: "commit" });
    await page.waitForURL(base + "/#upload-archive", { waitUntil: "commit" });
    await page.locator("#archive:enabled").waitFor();
    await focusedInput.waitFor();
    const restoredArchive = await wasRestored() === "true";
    if (restoredArchive) {
      expect(await focusedInput.evaluate((input: HTMLInputElement) => input.files?.[0]?.name)).toBe("kept.zip");
    }

    await page.goto(path(a));
    await expect.poll(recent).toBe(a);
    await projectSwitch("A").click();
    await page.locator(`#workspace-projects a[href="/projects/${b}"]`).click();
    await page.waitForURL(path(b));
    await expect.poll(recent).toBe(b);
    await page.goBack({ waitUntil: "commit" });
    await page.waitForURL(path(a), { waitUntil: "commit" });
    await expect.poll(recent).toBe(a);
    if (await wasRestored() === "true") {
      console.log("BFCache: подтверждён pageshow.persisted при возврате к A. Файл на главной: " + (restoredArchive ? "сохранён" : "новый документ"));
    } else {
      console.log("BFCache: Chrome вернул новый документ карты, проверяем обработчик через PageTransitionEvent.");
      await setRecent(b);
      await restore();
      await expect.poll(recent).toBe(a);
    }
    await page.goto(base);
    await projectsButton(page).click();
    await page.waitForURL(path(a));
    await expect.poll(recent).toBe(a);

    const touch = await chrome.newContext({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const touchPage = await touch.newPage();
    await touchPage.goto(base);
    expect(await touchPage.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const touchHeader = touchPage.locator(".site-header");
    const touchHeaderHeight = (await touchHeader.boundingBox())!.height;
    expect(touchHeaderHeight).toBe(100);
    await touchHeader.getByRole("link", { name: "Подготовка ZIP", exact: true }).click();
    await touchPage.waitForURL(base + "/#prepare-zip");
    await expect.poll(async () => (await touchPage.locator("#prepare-zip-heading").boundingBox())!.y).toBeGreaterThanOrEqual(touchHeaderHeight);
    for (const name of ["GitHub", "Telegram"]) {
      const link = (await touchPage.getByRole("link", { name, exact: true }).boundingBox())!;
      expect([link.width, link.height]).toEqual([44, 44]);
    }
    const themeButton = (await touchPage.locator(".theme-toggle").boundingBox())!;
    expect([themeButton.width, themeButton.height]).toEqual([44, 44]);
    for (const selector of [".header-nav-link", ".preview-tab", ".archive-picker", "#saved"]) {
      expect(await touchPage.locator(selector).evaluateAll((controls) =>
        controls.length > 0 && controls.every((control) => control.getBoundingClientRect().height >= 44))).toBe(true);
    }
    await touchPage.locator("#archive").setInputFiles({ name: "fixture.zip", mimeType: "application/zip", buffer: zip });
    for (const name of ["Построить карту", "Очистить"]) {
      expect((await touchPage.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await touchPage.goto(base + "/no-such-screen");
    expect((await touchPage.getByRole("link", { name: "На главную", exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const touchA = await importProject(touchPage, base, "A", designUiZip);
    await touchPage.goto(path(touchA) + "?scope=group%3Agroup%3Aworkspace%2Ften");
    await touchPage.locator(".float-project-switch").waitFor();
    expect(await touchPage.locator(".mobile-workspace-tabs .ws-tab-btn").evaluateAll((tabs) =>
      tabs.length === 3 && tabs.every((tab) => tab.getBoundingClientRect().height >= 44))).toBe(true);
    const fit = touchPage.getByRole("button", { name: "Вся карта", exact: true });
    const fitBounds = (await fit.boundingBox())!;
    expect([fitBounds.width, fitBounds.height]).toEqual([44, 44]);
    await fit.tap();
    expect(await fit.getByText("Вся карта", { exact: true }).isVisible()).toBe(false);
    const touchExport = touchPage.locator(".float-actions").getByRole("button", { name: "Скачать .md", exact: true });
    await touchExport.waitFor({ state: "visible" });
    const touchExportBounds = (await touchExport.boundingBox())!;
    expect(touchExportBounds.width).toBeGreaterThanOrEqual(44);
    expect(touchExportBounds.height).toBeGreaterThanOrEqual(44);
    await touch.close();

    const blocked = await context.newPage();
    await blocked.addInitScript((name) => {
      const get = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key === name) throw new DOMException("Test: storage blocked", "SecurityError");
        return get.call(this, key);
      };
    }, key);
    await blocked.goto(base);
    await projectsButton(blocked).click();
    await blocked.waitForURL(path(b));
    await blocked.close();

    const deleter = await context.newPage();
    await deleter.goto(path(a));
    const deleteProject = async () => {
      await deleter.getByRole("button", { name: "Сводка", exact: true }).click();
      return deleter.getByRole("button", { name: "Удалить проект…", exact: true });
    };
    const deleteA = await deleteProject();
    await deleteA.click();
    await deleter.getByRole("button", { name: "Отмена", exact: true }).click();
    expect(deleter.url()).toBe(path(a));
    await abortNextWrite(deleter);
    await deleteA.click();
    await deleter.getByRole("button", { name: "Подтвердить удаление", exact: true }).click();
    await deleter.getByRole("alert").filter({ hasText: /Не удалось (прочитать данные проекта|записать изменения)/u }).waitFor();
    expect(deleter.url()).toBe(path(a));
    await deleter.getByRole("button", { name: "Подтвердить удаление", exact: true }).click();
    await deleter.waitForURL(base + "/");
    await setRecent(b);
    await restore();
    await page.locator(".missing-page").waitFor();
    expect(await recent()).toBe(b);
    await deleter.evaluate(({ name, id }) => localStorage.setItem(name, id), { name: key, id: a });
    await projectsButton(deleter).click();
    await deleter.waitForURL(path(b));
    const deleteB = await deleteProject();
    await deleteB.click();
    await deleter.getByRole("button", { name: "Подтвердить удаление", exact: true }).click();
    await deleter.waitForURL(base + "/");
    await projectsButton(deleter).click();
    await deleter.waitForURL(base + "/projects");
  } finally {
    await chrome.close();
  }
}), 60_000);

it("сохраняет карту ZIP предельного размера без отправки исходника", () => withBuiltApp(async (base) => {
  const directory = mkdtempDisposableSync(join(temporaryRoot, "iznan-ui-archive-"));
  const context = await browser!.newContext();
  try {
    const archive = join(directory.path, "large.zip");
    const file = await open(archive, "wx");
    const reader = fixedZipStream(limits.zipBytes).getReader();
    const digest = createHash("sha256");
    try {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        digest.update(chunk.value);
        await file.writeFile(chunk.value);
      }
    } finally { await file.close(); }

    const page = await context.newPage();
    const id = await importProject(page, base, "large", archive);
    await page.reload();
    await page.getByRole("button", { name: "Сменить проект, текущий проект large" }).waitFor();
    const snapshot = await savedProject(page, id);
    expect(snapshot?.sha256).toBe(digest.digest("hex"));
    expect(snapshot?.map.edges).toContainEqual(expect.objectContaining({
      source: "file:web/index.html", target: "file:web/main.js", kind: "loads",
    }));
    expect(snapshot?.map.coverage).toContainEqual(expect.objectContaining({ path: "padding.bin", status: "skipped" }));
    const newContext = await browser!.newContext();
    try {
      const anotherBrowser = await newContext.newPage();
      await anotherBrowser.goto(page.url());
      await anotherBrowser.locator(".missing-page").waitFor();
    } finally { await newContext.close(); }

    await page.goto(base);
    const oversized = join(directory.path, "oversized.zip");
    const largeFile = await open(oversized, "wx");
    try { await largeFile.truncate(limits.zipBytes + 1); }
    finally { await largeFile.close(); }
    await page.locator("#archive").setInputFiles(oversized);
    await page.getByRole("alert").getByText(`Архив больше ${limits.zipBytes / (1024 * 1024)} МиБ.`, { exact: true }).waitFor();
    expect(await page.getByRole("button", { name: "Построить карту", exact: true }).count()).toBe(0);
  } finally {
    try { await context.close(); }
    finally { directory.remove(); }
  }
}), 60_000);
