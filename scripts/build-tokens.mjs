import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const tokensPath = resolve(root, "design-system/tokens.json");
const outputPath = resolve(root, "design-system/tokens.css");

function renderTokensCss(tokens) {
  const lines = [
    "/* Generated from design-system/tokens.json. Do not edit directly. */",
    "",
  ];

  for (const face of tokens.fontFaces) {
    lines.push("@font-face {");
    lines.push(`  font-family: "${face.family}";`);
    lines.push(`  src: url("${face.src}") format("${face.format}");`);
    lines.push(`  font-weight: ${face.weight};`);
    lines.push("  font-style: normal;");
    lines.push("  font-display: swap;");
    lines.push("}");
    lines.push("");
  }

  lines.push(":root {");
  lines.push("  color-scheme: light;");

  for (const [key, value] of Object.entries(tokens.colors.light)) {
    lines.push(`  --${key}: ${value};`);
  }

  lines.push("");
  for (const [key, value] of Object.entries(tokens.fonts)) {
    lines.push(`  --font-${key}: ${value};`);
  }

  lines.push("");
  for (const [key, value] of Object.entries(tokens.weights)) {
    lines.push(`  --weight-${key}: ${value};`);
  }

  lines.push("");
  for (const [name, role] of Object.entries(tokens.roles)) {
    lines.push(`  --role-${name}-family: var(--font-${role.family});`);
    lines.push(`  --role-${name}-size: ${role.size};`);
    lines.push(`  --role-${name}-line: ${role.lineHeight};`);
    lines.push(`  --role-${name}-weight: ${role.weight};`);
    lines.push(`  --role-${name}-tracking: ${role.tracking};`);
  }

  lines.push("");
  for (const [key, value] of Object.entries(tokens.space)) {
    lines.push(`  --space-${key}: ${value};`);
  }

  lines.push("");
  for (const [key, value] of Object.entries(tokens.radius)) {
    lines.push(`  --radius-${key}: ${value};`);
  }

  lines.push("");
  for (const [key, value] of Object.entries(tokens.control)) {
    lines.push(`  --control-${key}: ${value};`);
  }

  lines.push("");
  for (const [key, value] of Object.entries(tokens.layout)) {
    lines.push(`  --layout-${key}: ${value};`);
  }

  lines.push("");
  for (const [key, value] of Object.entries(tokens.motion)) {
    lines.push(`  --motion-${key}: ${value};`);
  }

  lines.push("}");
  lines.push("");
  lines.push('html[data-theme="dark"] {');
  lines.push("  color-scheme: dark;");

  for (const [key, value] of Object.entries(tokens.colors.dark)) {
    lines.push(`  --${key}: ${value};`);
  }

  lines.push("}");
  lines.push("");

  return lines.join("\n");
}

function validateTokens(tokens) {
  const required = ["fontFaces", "fonts", "weights", "colors", "roles", "space", "radius", "control", "layout", "breakpoints", "motion"];
  for (const section of required) {
    if (!tokens || typeof tokens[section] !== "object") {
      throw new Error(`design-system/tokens.json: отсутствует раздел "${section}".`);
    }
  }
  const lightKeys = Object.keys(tokens.colors.light).sort();
  const darkKeys = Object.keys(tokens.colors.dark).sort();
  if (JSON.stringify(lightKeys) !== JSON.stringify(darkKeys)) {
    const missingInDark = lightKeys.filter((k) => !darkKeys.includes(k));
    const missingInLight = darkKeys.filter((k) => !lightKeys.includes(k));
    throw new Error(
      `Расхождение ключей тем в tokens.json (dark: [${missingInDark.join(", ")}], light: [${missingInLight.join(", ")}]).`,
    );
  }
  for (const [name, role] of Object.entries(tokens.roles)) {
    for (const field of ["family", "size", "lineHeight", "weight", "tracking"]) {
      if (role[field] === undefined || role[field] === "") {
        throw new Error(`Роль "${name}" в tokens.json не задаёт поле "${field}".`);
      }
    }
    if (!tokens.fonts[role.family]) {
      throw new Error(`Роль "${name}" ссылается на неизвестный шрифт "${role.family}".`);
    }
  }
}

export function loadTokens() {
  const raw = readFileSync(tokensPath, "utf8");
  const tokens = JSON.parse(raw);
  validateTokens(tokens);
  return tokens;
}

export function verifyTokensCssSync() {
  const tokens = loadTokens();
  const expected = renderTokensCss(tokens);
  let actual = "";
  try {
    actual = readFileSync(outputPath, "utf8");
  } catch {
    return "design-system/tokens.css отсутствует. Выполни: npm run tokens";
  }
  if (actual.replace(/\r\n/g, "\n") !== expected) {
    return "design-system/tokens.css не совпадает с design-system/tokens.json. Выполни: npm run tokens";
  }
  return null;
}

if (import.meta.main) {
  const checkOnly = process.argv.includes("--check");
  if (checkOnly) {
    const error = verifyTokensCssSync();
    if (error) {
      console.error(error);
      process.exit(1);
    }
    console.log("tokens.css синхронизирован с tokens.json.");
  } else {
    const tokens = loadTokens();
    writeFileSync(outputPath, renderTokensCss(tokens), "utf8");
    console.log("Сгенерирован design-system/tokens.css из design-system/tokens.json.");
  }
}
