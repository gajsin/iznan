import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";

const nextUiFiles = /(?:^|\/)(?:page|layout|template|loading|error|global-error|not-found|default)\.[jt]sx?$/u;
const sourceFile = /(?<!\.d)\.[jt]sx?$/u;

function owningRenderer(node, ast) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isFunctionDeclaration(parent)) return parent.name?.text ?? "default";
    if (ts.isMethodDeclaration(parent)) return parent.name.getText(ast);
    if (ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) {
      if (ts.isVariableDeclaration(parent.parent)) return parent.parent.name.getText(ast);
      if (ts.isExportAssignment(parent.parent)) return "default";
    }
  }
  return "<module>";
}

function staticClasses(node, classes) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    for (const name of node.text.trim().split(/\s+/u)) if (name) classes.add(name);
    return;
  }
  if (ts.isTemplateExpression(node)) {
    // The first and last words adjacent to an interpolation may be partial names.
    for (const name of node.head.text.split(/\s+/u).slice(0, -1)) if (name) classes.add(name);
    for (const { expression, literal } of node.templateSpans) {
      staticClasses(expression, classes);
      const names = literal.text.split(/\s+/u).slice(1);
      if (!ts.isTemplateTail(literal)) names.pop();
      for (const name of names) if (name) classes.add(name);
    }
    return;
  }
  if (ts.isJsxExpression(node) && node.expression) staticClasses(node.expression, classes);
  if (ts.isParenthesizedExpression(node)) staticClasses(node.expression, classes);
  if (ts.isConditionalExpression(node)) {
    staticClasses(node.whenTrue, classes);
    staticClasses(node.whenFalse, classes);
  }
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      staticClasses(node.left, classes);
      staticClasses(node.right, classes);
    } else if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      staticClasses(node.right, classes);
    }
  }
}

function svgColorLiterals(node) {
  if (!node) return [];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    return svgColorLiterals(node.expression);
  }
  if (ts.isConditionalExpression(node)) return [...svgColorLiterals(node.whenTrue), ...svgColorLiterals(node.whenFalse)];
  return [];
}

function luminance(hex) {
  if (!/^#[a-f0-9]{6}$/iu.test(hex)) throw new Error(`Ожидался цвет sRGB: ${hex}`);
  const channels = hex.slice(1).match(/../gu).map((part) => parseInt(part, 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function checkContrast(tokens, errors) {
  const pairs = [
    ["ink", "surface-selected", 4.5],
    ...["ink", "muted", "danger"].flatMap((fg) =>
      ["paper", "surface", "surface-muted"].map((bg) => [fg, bg, 4.5])),
    ...["code-call", "code-number", "code-string"].flatMap((fg) =>
      ["paper", "surface", "surface-muted"].map((bg) => [fg, bg, 4.5])),
  ];
  for (const [theme, palette] of Object.entries(tokens.colors)) {
    for (const [fg, bg, minimum] of pairs) {
      const foreground = luminance(palette[fg]);
      const background = luminance(palette[bg]);
      const ratio = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      if (ratio < minimum) errors.push(`Контракт ${theme}: ${fg}/${bg} = ${ratio.toFixed(2)}, требуется ${minimum}:1.`);
    }
  }
}

export function uiInventory(root, paths, errors) {
  const inventory = { renderers: new Map(), classes: new Map(), css: new Set(), routes: new Set(), geometry: new Map(), tokenReads: new Map() };
  const contract = JSON.parse(readFileSync(resolve(root, "design-system/contract.json"), "utf8"));
  function localCss(importer, specifier) {
    const imported = resolve(dirname(resolve(root, importer)), specifier);
    const file = relative(root, imported).replaceAll("\\", "/");
    if (file.startsWith("../") || !existsSync(imported)) errors.push(`${importer} — недоступный собственный CSS ${file}.`);
    else inventory.css.add(file);
  }
  for (const path of paths) {
    const file = relative(root, path).replaceAll("\\", "/");
    if (file.endsWith(".css")) {
      inventory.css.add(file);
      continue;
    }
    if (!sourceFile.test(file)) continue;
    if (file.startsWith("app/") && nextUiFiles.test(file)) inventory.routes.add(file);
    const ast = ts.createSourceFile(file, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const tokenImports = new Set(ast.statements.flatMap((statement) =>
      ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)
        && resolve(dirname(path), statement.moduleSpecifier.text) === resolve(root, "design-system/tokens.json")
        && statement.importClause?.name ? [statement.importClause.name.text] : []));
    const approved = contract.geometry[file];
    const record = (kind, key, node) => {
      const used = inventory.geometry.get(file) ?? new Set();
      used.add(`${kind}:${key}`);
      inventory.geometry.set(file, used);
      if (!approved?.[kind]?.includes(key)) {
        const line = ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;
        errors.push(`${file}:${line} — геометрия ${key} без объяснения и роли в контракте.`);
      }
    };
    const visit = (node) => {
      if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
        && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)
        && tokenImports.has(node.expression.expression.text)) {
        const key = ts.isPropertyAccessExpression(node) ? node.name.text
          : ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text : null;
        if (key) {
          const reads = inventory.tokenReads.get(file) ?? new Set();
          reads.add(`${node.expression.name.text}:${key}`);
          inventory.tokenReads.set(file, reads);
        }
      }
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxElement(node) || ts.isJsxFragment(node)
        || (ts.isCallExpression(node) && /^(?:React\.)?createElement$/u.test(node.expression.getText(ast)))) {
        const names = inventory.renderers.get(file) ?? new Set();
        names.add(owningRenderer(node, ast));
        inventory.renderers.set(file, names);
      }
      const imported = ts.isImportDeclaration(node) ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
      if (imported && ts.isStringLiteral(imported) && /^\.{1,2}\/.*\.css$/u.test(imported.text)) localCss(file, imported.text);
      if (ts.isJsxAttribute(node) && ["style", "strokeWidth"].includes(node.name.getText(ast))) {
        const attribute = node.name.getText(ast);
        record("attributes", attribute, node);
        if (attribute === "style" && node.initializer && ts.isJsxExpression(node.initializer)) {
          const value = node.initializer.expression;
          if (value && ts.isObjectLiteralExpression(value)) {
            for (const prop of value.properties) {
              if (!ts.isPropertyAssignment(prop) || !approved?.styleKeys?.includes(prop.name.getText(ast))) {
                errors.push(`${file} — незарегистрированное inline-свойство ${prop.getText(ast)}.`);
              }
            }
          } else if (value?.getText(ast) !== approved?.forwardedStyle) {
            errors.push(`${file} — источник inline-стиля не указан в контракте.`);
          }
        }
      }
      if (ts.isJsxAttribute(node) && node.name.getText(ast) === "className" && node.initializer) {
        const owner = `${file}:${owningRenderer(node, ast)}`;
        const classes = inventory.classes.get(owner) ?? new Set();
        staticClasses(node.initializer, classes);
        inventory.classes.set(owner, classes);
      }
      if (ts.isJsxAttribute(node) && ["fill", "stroke"].includes(node.name.getText(ast))) {
        for (const color of svgColorLiterals(node.initializer)) {
          if (!/^(?:none|transparent|currentColor|var\(--[-\w]+\))$/u.test(color)) {
            errors.push(`${file} — SVG-цвет ${color} должен ссылаться на токен.`);
          }
        }
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isPropertyAccessExpression(node.left) && ts.isPropertyAccessExpression(node.left.expression)
        && node.left.expression.name.text === "style") record("writes", node.left.name.text, node);
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ts.isPropertyAccessExpression(node.expression.expression) && node.expression.expression.name.text === "style"
        && ["setProperty", "removeProperty"].includes(node.expression.name.text)) {
        const key = node.arguments[0];
        record("writes", key && ts.isStringLiteral(key) ? key.text : "<dynamic>", node);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === "matchMedia" && node.arguments[0]?.getText(ast).includes("width")
        && /\b\d+px\b/u.test(node.arguments[0].getText(ast))) {
        errors.push(`${file} — брейкпоинт JS должен ссылаться на токены или правило карты.`);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  for (const file of inventory.css) {
    const source = readFileSync(resolve(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
    for (const [_, imported] of source.matchAll(/@import\s+(?:url\(\s*)?["']?([^\s"')]+\.css)(?=[\s"');])/gu)) {
      if (!/^(?:[\w+.-]+:|\/)/u.test(imported)) localCss(file, imported);
    }
  }
  return { inventory, contract };
}

function compare(actual, expected, label, errors) {
  for (const key of actual) if (!expected.has(key)) errors.push(`${label} ${key} — вне контракта дизайн-системы.`);
  for (const key of expected) if (!actual.has(key)) errors.push(`${label} ${key} — устаревшая запись контракта.`);
}

export function checkUiContract(root, inventory, cssInventory, contract, tokens, declaredVars, errors) {
  const layerSource = readFileSync(resolve(root, "app/layers.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").trim();
  const layers = layerSource.match(/^@layer\s+([^;]+);$/u)?.[1].split(",").map((name) => name.trim());
  if (layers?.join(",") !== contract.layers.join(",")) errors.push("app/layers.css — порядок CSS-слоёв расходится с контрактом.");
  compare(inventory.routes, new Set(Object.keys(contract.routes)), "Маршрут", errors);
  compare(inventory.css, new Set(Object.keys(contract.styles)), "CSS", errors);
  if (!contract.externalClasses.purpose.trim()) errors.push("Адаптер React Flow не объясняет пакетные классы.");
  const actualRenderers = [...inventory.renderers].flatMap(([file, names]) => [...names].map((name) => `${file}:${name}`));
  const ownedRenderers = Object.entries(contract.renderers).flatMap(([file, names]) => Object.keys(names).map((name) => `${file}:${name}`));
  compare(new Set(actualRenderers), new Set(ownedRenderers), "Визуальный рендерер", errors);

  for (const [file, rule] of Object.entries(contract.geometry)) {
    if (!rule.purpose.trim()) errors.push(`${file} — у исключения геометрии нет обоснования.`);
    const expected = new Set(["attributes", "writes"].flatMap((key) => (rule[key] ?? []).map((value) => `${key}:${value}`)));
    compare(inventory.geometry.get(file) ?? new Set(), expected, file, errors);
  }
  const testedRoles = new Set();
  const validateRole = (role, owner) => {
    if (!contract.roles[role]) errors.push(`${owner} — неизвестная визуальная роль ${role}.`);
  };
  const classRoles = new Map();
  for (const [role, names] of Object.entries(contract.selectors)) {
    for (const name of names) {
      if (classRoles.has(name)) errors.push(`Селектор .${name} назначен двум визуальным ролям.`);
      classRoles.set(name, role);
      validateRole(role, `.${name}`);
    }
  }
  const foundClasses = new Set();
  const checkClass = (name, owner) => {
    if (name.endsWith("-") && contract.dynamicClasses[name]) return;
    foundClasses.add(name);
    if (!classRoles.has(name)) errors.push(`${owner} — селектор .${name} без визуальной роли.`);
  };
  for (const [file, { roles, selectors, layers, unlayered }] of Object.entries(contract.styles)) {
    roles.forEach((role) => validateRole(role, file));
    const rules = cssInventory.get(file);
    compare(rules?.selectors ?? new Set(), new Set(selectors), `Селектор CSS ${file}:`, errors);
    compare(rules?.layers ?? new Set(), new Set(layers), `Слой CSS ${file}:`, errors);
    compare(rules?.unlayered ?? new Set(), new Set(unlayered), `Незаслоённое правило CSS ${file}:`, errors);
    const styled = new Set([...(rules?.classes ?? [])].map((name) => classRoles.get(name)).filter(Boolean));
    if (styled.size) compare(styled, new Set(roles), `Роль CSS ${file}:`, errors);
  }
  for (const [file, { classes }] of cssInventory) for (const name of classes) checkClass(name, file);
  for (const [owner, names] of inventory.classes) for (const name of names) checkClass(name, owner);
  for (const name of classRoles.keys()) if (!foundClasses.has(name)) errors.push(`Селектор .${name} — устаревшая запись контракта.`);

  for (const [file, renderers] of Object.entries(contract.renderers)) {
    for (const [name, roles] of Object.entries(renderers)) {
      const owner = `${file}:${name}`;
      const authored = new Set([...(inventory.classes.get(owner) ?? [])].map((cls) => classRoles.get(cls)).filter(Boolean));
      for (const role of roles) validateRole(role, owner);
      for (const role of authored) if (!roles.includes(role)) errors.push(`${owner} — визуальная ветка ${role} не указана в контракте.`);
      if (authored.size) {
        for (const role of roles) if (!authored.has(role)) errors.push(`${owner} — устаревшая визуальная ветка ${role}.`);
      }
    }
  }
  const testRoutes = new Set();
  const targetsInUse = new Set();
  for (const [context, stateGroup] of Object.entries(contract.checks)) {
    testRoutes.add(stateGroup.routeFile);
    if (!stateGroup.name.trim() || !Object.keys(stateGroup.states).length) errors.push(`${context} — у маршрута нет сценариев.`);
    for (const [state, { name, targets }] of Object.entries(stateGroup.states)) {
      if (!name.trim() || !Object.keys(targets).length) errors.push(`${context}/${state} — нет проверяемой роли или описания.`);
      for (const [selector, role] of Object.entries(targets)) {
        const owner = `${context}/${state} ${selector}`;
        validateRole(role, owner);
        testedRoles.add(role);
        targetsInUse.add(selector);
        const manual = contract.semanticTargets[selector];
        if (manual) {
          if (manual.role !== role || !manual.purpose.trim()) errors.push(`${owner} — ожидалась роль ${manual.role}.`);
          continue;
        }
        for (const part of selector.split(",")) {
          const classes = [...part.matchAll(/\.([\w-]+)/gu)].map((match) => match[1]);
          for (const name of classes) {
            if (!classRoles.has(name)) errors.push(`${owner} — неизвестный селектор .${name}.`);
          }
          const className = classes.findLast((name) => !name.startsWith("is-")) ?? classes.at(-1);
          if (classRoles.get(className) !== role) errors.push(`${owner} — роль ${role} расходится с владельцем селектора.`);
        }
      }
    }
  }
  for (const selector of Object.keys(contract.semanticTargets)) {
    if (!targetsInUse.has(selector)) errors.push(`${selector} — исключение браузерной цели больше не используется.`);
  }
  compare(new Set([...inventory.routes].filter((file) => !/\/layout\.[jt]sx?$/u.test(file))), testRoutes, "Маршрут без соответствующего браузерного сценария", errors);
  for (const [selector, properties] of Object.entries(contract.computed)) {
    for (const [, name] of selector.matchAll(/\.([\w-]+)/gu)) {
      if (!classRoles.has(name)) errors.push(`${selector} — неизвестный селектор вычисленного свойства .${name}.`);
    }
    for (const token of Object.values(properties)) {
      if (!["transparent", "0px", "none"].includes(token) && !declaredVars.has(`--${token}`)) errors.push(`${selector} — неизвестный токен --${token}.`);
    }
  }
  for (const [id, role] of Object.entries(contract.roles)) {
    if (!role.name.trim() || !role.purpose.trim()) errors.push(`${id} — визуальная роль не обоснована.`);
    if (!testedRoles.has(id)) errors.push(`${id} — у визуальной роли нет браузерной проверки.`);
    for (const token of role.tokens) {
      if (!declaredVars.has(`--${token}`)) errors.push(`${id} — несуществующий токен --${token}.`);
    }
    for (const token of Object.values(role.rules ?? {}).filter((value) => typeof value === "string")) {
      if (!role.tokens.includes(token)) errors.push(`${id} — проверяемый токен --${token} отсутствует в описании роли.`);
    }
  }
  checkContrast(tokens, errors);
}
