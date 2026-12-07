import { existsSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { loadTokens, verifyTokensCssSync } from "./build-tokens.mjs";
import { checkUiContract, uiInventory } from "./ui-contract.mjs";

const root = resolve(import.meta.dirname, "..");

const TYPOGRAPHY_PROPS = new Set([
  "font",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "font-family",
]);

const SPACING_PROP_RE = /^(?:margin|padding|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$/;
const RADIUS_PROP_RE = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/;
const RAW_UNIT_RE = /\b\d+(?:\.\d+)?(?:px|rem|em)\b/i;
const RAW_COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|hwb|lab|lch|color)\s*\(/i;
const PAINT_PROP_RE = /^(?:background|color|fill|stroke|[a-z-]+-color)$/;
const PAINT_KEYWORDS = new Set(["currentcolor", "transparent", "none", "inherit", "initial", "unset", "revert", "revert-layer"]);
const BORDER_PAINT_RE = /^(?:outline|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?)$/;
const BORDER_KEYWORDS = new Set([...PAINT_KEYWORDS, "auto", "thin", "medium", "thick", "hidden",
  "dotted", "dashed", "solid", "double", "groove", "ridge", "inset", "outset"]);

function hasRawPaint(prop, value) {
  if (RAW_COLOR_RE.test(value)) return true;
  const paint = value.toLowerCase();
  if (PAINT_PROP_RE.test(prop) && /^[a-z-]+$/u.test(paint)) return !PAINT_KEYWORDS.has(paint);
  if (BORDER_PAINT_RE.test(prop) && [...paint.matchAll(/(?<![\w-])([a-z][\w-]*)(?![\w(-])/gu)]
    .some(([, word]) => !BORDER_KEYWORDS.has(word))) return true;
  // The interpolation space follows "in". Bare color operands follow commas.
  return /\bcolor-mix\(/u.test(paint) && [...paint.matchAll(/,\s*([a-z][\w-]*)(?![\w(-])/gu)]
    .some(([, word]) => !PAINT_KEYWORDS.has(word));
}
const DYNAMIC_CLASS_PREFIXES = ["tok-", "t-", "react-flow"];

function walkFiles(dir, exts) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

function stripCommentsPreserveLines(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    if (css[i] === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      const slice = end === -1 ? css.slice(i) : css.slice(i, end + 2);
      out += slice.replace(/[^\n]/g, " ");
      i = end === -1 ? css.length : end + 2;
    } else {
      out += css[i];
      i++;
    }
  }
  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/** Character-level scanner for declarations and selector blocks. */
function scanStylesheet(cleanCss) {
  const declarations = [];
  const selectors = new Set();
  const layers = new Set();
  const unlayered = new Set();
  const mediaQueries = [];
  const blocks = [];
  let inString = "";
  let parenDepth = 0;
  let tokenStart = 0;

  function flushStatement(endIndex) {
    const raw = cleanCss.slice(tokenStart, endIndex);
    const trimmed = raw.trim();
    if (/^@layer\s+/iu.test(trimmed)) layers.add(trimmed);
    if (!trimmed || trimmed.startsWith("@")) return;
    const colon = raw.indexOf(":");
    if (colon === -1) return;
    const name = raw.slice(0, colon).trim();
    const prop = name.startsWith("--") ? name : name.toLowerCase();
    const val = raw.slice(colon + 1).replace(/\s+/g, " ").replace(/\s*!important\s*$/iu, "").trim();
    if (!/^[a-z-][a-z0-9-]*$/i.test(prop) || !val) return;
    const propOffset = raw.search(/[a-z-]/i);
    declarations.push({ prop, val, line: lineNumberAt(cleanCss, tokenStart + Math.max(0, propOffset)) });
  }

  for (let i = 0; i < cleanCss.length; i++) {
    const ch = cleanCss[i];
    if (inString) {
      if (ch === "\\") { i++; continue; }
      if (ch === inString) inString = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === "(") { parenDepth++; continue; }
    if (ch === ")") { parenDepth = Math.max(0, parenDepth - 1); continue; }
    if (parenDepth > 0) continue;

    if (ch === "{") {
      const prelude = cleanCss.slice(tokenStart, i).trim();
      const layer = prelude.match(/^@layer(?:\s+(.*))?$/iu);
      if (layer) layers.add(layer[1] ?? "<без имени>");
      const parent = blocks.at(-1);
      const layered = Boolean(layer || parent?.layered);
      const animated = parent?.animated || /^@(?:-webkit-)?keyframes\b/iu.test(prelude);
      if (prelude && !animated && !prelude.startsWith("@")) {
        const selector = prelude.replace(/\s+/gu, " ");
        selectors.add(selector);
        if (!layered) unlayered.add(selector);
      }
      if (/^@media\b/iu.test(prelude)) mediaQueries.push({ prelude, line: lineNumberAt(cleanCss, tokenStart + cleanCss.slice(tokenStart, i).search(/\S/u)) });
      blocks.push({ layered, animated });
      tokenStart = i + 1;
    } else if (ch === ";") {
      flushStatement(i);
      tokenStart = i + 1;
    } else if (ch === "}") {
      flushStatement(i);
      blocks.pop();
      tokenStart = i + 1;
    }
  }
  return { declarations, selectors, layers, unlayered, mediaQueries };
}

function checkSpacingValue(value) {
  const stripped = value
    .replace(/var\(\s*--(?:space|control|layout)-[a-z0-9-]+\s*\)/g, "SPACE");
  return !RAW_UNIT_RE.test(stripped);
}

function checkRadiusValue(value) {
  const parts = value.trim().split(/\s+/);
  return parts.every((part) => part === "0" || /^var\(\s*--radius-[a-z0-9-]+\s*\)$/.test(part));
}

function checkRoleValue(prop, value) {
  if (value === "inherit" || value === "normal") return true;
  if (prop === "font-family") return /^var\(\s*--(?:role-[a-z0-9-]+-family|font-[a-z0-9-]+)\s*\)$/.test(value);
  if (prop === "font-size") return /^var\(\s*--role-[a-z0-9-]+-size\s*\)$/.test(value);
  if (prop === "line-height") return /^var\(\s*--role-[a-z0-9-]+-line\s*\)$/.test(value);
  if (prop === "font-weight") return /^var\(\s*--(?:role-[a-z0-9-]+-weight|weight-[a-z0-9-]+)\s*\)$/.test(value);
  if (prop === "letter-spacing") return /^var\(\s*--role-[a-z0-9-]+-tracking\s*\)$/.test(value);
  return false;
}

function checkCssFile(relPath, allowedBreakpoints, usedBreakpoints, declaredVars, errors, definedClasses, cssInventory) {
  const fullPath = resolve(root, relPath);
  const raw = readFileSync(fullPath, "utf8");
  const rawLines = raw.split(/\r?\n/);
  const clean = stripCommentsPreserveLines(raw);

  if (relPath === "design-system/tokens.css" || relPath === "app/layers.css") return;
  const isRoles = relPath === "design-system/roles.css";

  const { declarations, selectors, layers, unlayered, mediaQueries } = scanStylesheet(clean);
  const classes = new Set([...selectors].flatMap((selector) => [...selector.replace(/(["'])(?:\\.|(?!\1).)*\1/gu, "")
    .matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/gu)].map((match) => match[1])));
  cssInventory.set(relPath, { classes, selectors, layers, unlayered });
  for (const cls of classes) {
    if (!DYNAMIC_CLASS_PREFIXES.some((prefix) => cls.startsWith(prefix))) {
      if (!definedClasses.has(cls)) definedClasses.set(cls, relPath);
    }
  }

  for (const { prelude, line } of mediaQueries) {
    for (const [, condition] of prelude.matchAll(/\(((?:[^()]|\([^()]*\))*)\)/gu)) {
      if (!/\bwidth\b/iu.test(condition)) continue;
      const values = condition.trim().split(/\s*(?:[<>]=?|=|:)\s*/u)
        .filter((part) => !/^(?:(?:min|max)-)?width$/iu.test(part));
      for (const value of values) {
        if (!allowedBreakpoints.has(value)) {
          errors.push(`${relPath}:${line} — брейкпоинт "${value}" не объявлен в design-system/tokens.json.`);
        } else if (relPath !== "app/styles/design-system.css") {
          usedBreakpoints.add(value);
        }
      }
    }
  }

  for (const { prop, val, line } of declarations) {
    const rawLine = rawLines[line - 1] ?? "";
    const hasAllow = /\/\*\s*ds-allow:[^*]+\*\//.test(rawLine);

    if (declaredVars.has(prop)) {
      errors.push(`${relPath}:${line} — токен "${prop}" задаётся только в design-system/tokens.json.`);
    }

    if (TYPOGRAPHY_PROPS.has(prop)) {
      if (!isRoles) {
        errors.push(`${relPath}:${line} — запрещено задавать "${prop}" вне design-system/roles.css.`);
      } else if (!hasAllow && !checkRoleValue(prop, val)) {
        errors.push(`${relPath}:${line} — "${prop}: ${val}" в roles.css должен ссылаться на токен из tokens.json.`);
      }
    }

    if (!hasAllow && SPACING_PROP_RE.test(prop) && !checkSpacingValue(val)) {
      errors.push(`${relPath}:${line} — "${prop}: ${val}" использует сырые единицы вместо var(--space-*).`);
    }

    if (!hasAllow && RADIUS_PROP_RE.test(prop) && !checkRadiusValue(val)) {
      errors.push(`${relPath}:${line} — "${prop}: ${val}" должен использовать var(--radius-*) или 0.`);
    }

    if (!hasAllow && hasRawPaint(prop, val)) {
      errors.push(`${relPath}:${line} — сырой цвет в "${prop}: ${val}" вместо токена из tokens.css.`);
    }
  }
}

/** Collect class tokens from className attributes & className helper strings (ignoring id= / aria-controls=). */
function collectUsedClassTokens() {
  const codeFiles = [
    ...walkFiles(resolve(root, "app"), [".ts", ".tsx", ".js", ".jsx"]),
    ...walkFiles(resolve(root, "src"), [".ts", ".tsx", ".js", ".jsx"]),
  ];
  const tokens = new Set();

  for (const file of codeFiles) {
    const text = readFileSync(file, "utf8");
    // Strip id="...", aria-controls="...", aria-labelledby="...", htmlFor="..." so IDs don't mask dead CSS classes
    const withoutIds = text.replace(/\b(?:id|aria-controls|aria-labelledby|aria-describedby|htmlFor)\s*=\s*(?:"[^"]*"|'[^']*')/g, "");
    for (const m of withoutIds.matchAll(/[a-zA-Z_-][a-zA-Z0-9_-]*/g)) {
      tokens.add(m[0]);
    }
  }
  return tokens;
}

function checkUnusedClasses(definedClasses, errors) {
  const used = collectUsedClassTokens();
  for (const [cls, file] of [...definedClasses.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!used.has(cls)) {
      errors.push(`${file} — неиспользуемый CSS-класс ".${cls}".`);
    }
  }
}

function checkTsxInlineStyles(errors) {
  const uiFiles = [
    ...walkFiles(resolve(root, "app"), [".tsx", ".jsx"]),
    ...walkFiles(resolve(root, "src"), [".tsx", ".jsx"]),
  ];
  for (const full of uiFiles) {
    const rel = relative(root, full).replace(/\\/g, "/");
    const lines = readFileSync(full, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/borderRadius\s*:\s*(?:\d+|["']\d+(?:\.\d+)?(?:px|rem|em)["'])/.test(line)) {
        errors.push(`${rel}:${i + 1} — хардкодный borderRadius в TSX вместо var(--radius-*).`);
      }
      if (/\b(?:fontSize|fontWeight|lineHeight|letterSpacing)\s*:/.test(line)) {
        errors.push(`${rel}:${i + 1} — инлайн-типографика в TSX вместо роли в roles.css.`);
      }
      if (/\b(?:margin|padding|gap)(?:Top|Right|Bottom|Left|Inline|Block)?\s*:\s*(?:\d+|["']\d+(?:\.\d+)?(?:px|rem|em)["'])/.test(line)) {
        errors.push(`${rel}:${i + 1} — хардкодный отступ в TSX вместо var(--space-*).`);
      }
      if (/\b(?:color|background|backgroundColor|borderColor|stroke|fill)\s*:\s*["']#[0-9a-fA-F]{3,8}["']/.test(line)) {
        errors.push(`${rel}:${i + 1} — хардкодный hex-цвет в TSX вместо токена из tokens.css.`);
      }
    }
  }
}

function collectDeclaredTokenVars(tokens) {
  const vars = new Set();
  for (const key of Object.keys(tokens.colors.light)) vars.add(`--${key}`);
  for (const key of Object.keys(tokens.fonts)) vars.add(`--font-${key}`);
  for (const key of Object.keys(tokens.weights)) vars.add(`--weight-${key}`);
  for (const name of Object.keys(tokens.roles)) {
    vars.add(`--role-${name}-family`);
    vars.add(`--role-${name}-size`);
    vars.add(`--role-${name}-line`);
    vars.add(`--role-${name}-weight`);
    vars.add(`--role-${name}-tracking`);
  }
  for (const key of Object.keys(tokens.space)) vars.add(`--space-${key}`);
  for (const key of Object.keys(tokens.radius)) vars.add(`--radius-${key}`);
  for (const key of Object.keys(tokens.control)) vars.add(`--control-${key}`);
  for (const key of Object.keys(tokens.layout)) vars.add(`--layout-${key}`);
  for (const key of Object.keys(tokens.motion)) vars.add(`--motion-${key}`);
  return vars;
}

function checkDuplicateTokenValues(tokens, errors) {
  for (const section of ["fonts", "weights", "space", "radius", "control", "layout", "breakpoints", "motion"]) {
    const seen = new Map();
    for (const [key, value] of Object.entries(tokens[section])) {
      const norm = String(value).trim().toLowerCase();
      if (seen.has(norm)) {
        errors.push(`design-system/tokens.json — дубль значения в "${section}": "${key}" совпадает с "${seen.get(norm)}" (${value}).`);
      } else {
        seen.set(norm, key);
      }
    }
  }
  const colorPairs = new Map();
  for (const [key, lightVal] of Object.entries(tokens.colors.light)) {
    const pair = `${String(lightVal).trim().toLowerCase()}|${String(tokens.colors.dark[key]).trim().toLowerCase()}`;
    if (colorPairs.has(pair)) {
      errors.push(`design-system/tokens.json — дубль цвета "${key}" совпадает с "${colorPairs.get(pair)}" в обеих темах.`);
    } else {
      colorPairs.set(pair, key);
    }
  }
}

function stripCodeComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

const SHOWCASE_FILES = new Set([
  "app/styles/design-system.css",
  "app/design-system/page.tsx",
  "src/ui/ds-swatch.tsx",
]);

function checkTokenUsageAndRefs(tokens, cssFiles, usedBreakpoints, declared, tokenReads, errors) {
  const allCodeFiles = [
    ...walkFiles(resolve(root, "app"), [".ts", ".tsx", ".js", ".jsx"]),
    ...walkFiles(resolve(root, "src"), [".ts", ".tsx", ".js", ".jsx"]),
  ].map((full) => ({ rel: relative(root, full).replace(/\\/g, "/"), full }));

  const allCheckedFiles = [
    ...cssFiles
      .filter((rel) => rel !== "design-system/tokens.css")
      .map((rel) => ({ rel, full: resolve(root, rel) })),
    ...allCodeFiles,
  ];

  const usedProductVars = new Set();
  for (const { rel, full } of allCheckedFiles) {
    if (SHOWCASE_FILES.has(rel)) continue;
    const raw = readFileSync(full, "utf8");
    const text = full.endsWith(".css") ? stripCommentsPreserveLines(raw) : stripCodeComments(raw);
    for (const m of text.matchAll(/(?<![a-zA-Z0-9_-])--[a-z0-9-]+(?![a-zA-Z0-9_-])/g)) {
      usedProductVars.add(m[0]);
    }
  }
  for (const [file, reads] of tokenReads) {
    if (SHOWCASE_FILES.has(file)) continue;
    for (const read of reads) {
      const [section, key] = read.split(":");
      if (section === "breakpoints") usedBreakpoints.add(tokens.breakpoints[key]);
      else if (["control", "fonts", "layout", "motion", "radius", "space", "weights"].includes(section)) {
        const prefix = section === "fonts" || section === "weights" ? section.slice(0, -1) : section;
        usedProductVars.add(`--${prefix}-${key}`);
      }
    }
  }
  for (const [name, role] of Object.entries(tokens.roles)) {
    if (usedProductVars.has(`--role-${name}-family`)) {
      usedProductVars.add(`--font-${role.family}`);
    }
  }

  for (const tokenVar of [...declared].sort()) {
    if (!usedProductVars.has(tokenVar)) {
      errors.push(`design-system/tokens.json — неиспользуемый токен "${tokenVar}" (0 использований вне /design-system).`);
    }
  }

  for (const [key, bp] of Object.entries(tokens.breakpoints)) {
    if (!usedBreakpoints.has(bp)) {
      errors.push(`design-system/tokens.json — неиспользуемый брейкпоинт "${key}" (${bp}).`);
    }
  }

  for (const { rel, full } of allCheckedFiles) {
    const raw = readFileSync(full, "utf8");
    const text = full.endsWith(".css") ? stripCommentsPreserveLines(raw) : stripCodeComments(raw);
    for (const m of text.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,|\))/g)) {
      const ref = m[1];
      if (!declared.has(ref)) {
        const line = lineNumberAt(text, m.index ?? 0);
        errors.push(`${rel}:${line} — ссылка на несуществующий токен "var(${ref})".`);
      }
    }
  }
}

const tokens = loadTokens();
const declaredVars = collectDeclaredTokenVars(tokens);
const allowedBreakpoints = new Set(Object.values(tokens.breakpoints));
const usedBreakpoints = new Set();

const errors = [];
const definedClasses = new Map();
const cssInventory = new Map();
const uiSources = ["app", "src", "design-system"].flatMap((dir) =>
  walkFiles(resolve(root, dir), [".css", ".ts", ".tsx", ".js", ".jsx"]));
const { contract, inventory } = uiInventory(root, uiSources, errors);
const cssFiles = [...inventory.css].sort();

const syncError = verifyTokensCssSync();
if (syncError) errors.push(syncError);
checkDuplicateTokenValues(tokens, errors);

for (const rel of cssFiles) {
  checkCssFile(rel, allowedBreakpoints, usedBreakpoints, declaredVars, errors, definedClasses, cssInventory);
}
checkUnusedClasses(definedClasses, errors);
checkTokenUsageAndRefs(tokens, cssFiles, usedBreakpoints, declaredVars, inventory.tokenReads, errors);
checkTsxInlineStyles(errors);
checkUiContract(root, inventory, cssInventory, contract, tokens, declaredVars, errors);

if (errors.length > 0) {
  console.error(`check-styles: найдено нарушений — ${errors.length}:`);
  for (const err of errors) console.error("  - " + err);
  process.exit(1);
}

const declaredCount = declaredVars.size;
const selectorCount = [...cssInventory.values()].reduce((count, { selectors }) => count + selectors.size, 0);
console.log(
  `check-styles: OK (${cssFiles.length} файлов CSS, ${selectorCount} блоков селекторов, ${definedClasses.size} классов, ${declaredCount} активных токенов, 0 дублей, tokens.css синхронизирован).`,
);
