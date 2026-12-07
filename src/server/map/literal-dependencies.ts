import posix from "path-browserify";
import type { Node } from "web-tree-sitter";
import type { Declaration, LanguageFacts, PhysicalRange, StaticReference } from "./language-facts.js";
import type { ExtractedFile } from "./extract.js";
import { anchor } from "./source-syntax.js";
import type { Anchor } from "./source-syntax.js";
import { hasBashShebang, readBashFunctions } from "./bash-source.js";
import { readPhpFacts } from "./php-source.js";

function relativeToFile(path: string, value: string | null) {
  if (!value || value.length > 512 || value.startsWith("/") || /[\\:\x00-\x1f]/u.test(value)) return null;
  // Collapsing "missing/../file" would assert that an unverified directory exists.
  const parts = value.split("/").filter((part) => part && part !== ".");
  const firstName = parts.findIndex((part) => part !== "..");
  if (firstName !== -1 && parts.slice(firstName).includes("..")) return null;
  const target = posix.join(posix.dirname(path), value).replace(/\/$/u, "");
  return target === ".." || target.startsWith("../") ? null : target;
}

function fileTarget(path: string, value: string | null): StaticReference["target"] {
  if (value?.endsWith("/") || value?.endsWith("/.") || value?.endsWith("/..")) return null;
  const target = relativeToFile(path, value);
  return target ? { kind: "files", paths: [target] } : null;
}

function simpleString(node: Node | null | undefined) {
  if (!node || node.endIndex - node.startIndex > 514) return null;
  const text = node.text;
  if (text.length < 2 || !["'", '"'].includes(text[0]) || text.at(-1) !== text[0] || /[\\\r\n]/u.test(text)) return null;
  return text.slice(1, -1);
}

const cTypes = new Set(["struct_specifier", "union_specifier", "class_specifier", "enum_specifier"]);

function cDeclarations(scope: Node, namespace = ""): Declaration[] {
  return scope.namedChildren.flatMap(node => {
    if (node.hasError) return [];
    if (node.type === "namespace_definition") {
      const body = node.childForFieldName("body");
      const name = node.childForFieldName("name");
      return body ? cDeclarations(body, namespace + (name ? name.text + "::" : "")) : [];
    }
    const item = node.type === "template_declaration" ? node.lastNamedChild : node;
    if (!item) return [];
    if (item.type === "function_definition") {
      let declarator = item.childForFieldName("declarator");
      while (declarator && !["identifier", "qualified_identifier", "operator_name", "destructor_name"].includes(declarator.type)) {
        declarator = declarator.childForFieldName("declarator")
          ?? (declarator.type === "parenthesized_declarator" ? declarator.firstNamedChild : null);
      }
      return declarator ? [{ ...anchor(node), kind: "function" as const, name: namespace + declarator.text }] : [];
    }
    const type = cTypes.has(item.type) ? item : item.childForFieldName("type");
    const name = type && cTypes.has(type.type) ? type.childForFieldName("name") : null;
    return name && (type === item || type?.childForFieldName("body"))
      ? [{ ...anchor(node), kind: "class" as const, name: namespace + name.text }] : [];
  });
}

function cIncludeGuard(root: Node) {
  const top = root.namedChildren.filter(child => child.type !== "comment");
  if (root.type !== "translation_unit" || top.length !== 1) return null;
  const [guard] = top;
  if (guard.type !== "preproc_ifdef" || guard.firstChild?.type !== "#ifndef"
    || guard.childForFieldName("alternative") || guard.lastChild?.type !== "#endif" || guard.lastChild.isMissing) return null;
  const name = guard.childForFieldName("name");
  const definition = guard.namedChildren.find(child => child.id !== name?.id && child.type !== "comment");
  return name && !name.isMissing && definition?.type === "preproc_def" && !definition.hasError
    && definition.childForFieldName("name")?.text === name.text ? guard : null;
}

function cIncludes(root: Node, path: string, guard: Node | null): StaticReference[] {
  // Recovery can move a directive out of its conditional. Only trust the
  // complete prefix before the first damaged construct, including inside the file guard.
  const damaged = root.hasError ? (guard ?? root).children.find((child) =>
    child.hasError || child.isMissing || (root.isError
      && !["comment", "preproc_include", "preproc_if", "preproc_ifdef"].includes(child.type))) : null;
  return root.descendantsOfType("preproc_include").flatMap((include): StaticReference[] => {
    const header = include.childForFieldName("path");
    if (!header || include.hasError || header.isMissing) return [];
    const uncertain = damaged && include.endIndex > damaged.startIndex;
    const local = header.type === "string_literal" ? simpleString(header) : null;
    let parent = include.parent;
    while (parent && !["preproc_if", "preproc_ifdef", "preproc_elif", "preproc_else"].includes(parent.type)) parent = parent.parent;
    const conditional = parent !== null && parent.id !== guard?.id;
    const external = !uncertain && !conditional && header.type === "system_lib_string";
    return [{
      ...anchor(header), line: include.startPosition.row + 1,
      kind: "imports", label: "Подключает заголовок " + header.text.slice(0, 180),
      ...(external && { external, reference: header.text }),
      target: uncertain || conditional ? null : fileTarget(path, local),
      reason: uncertain ? "Область действия директивы не подтверждена после ошибки разбора"
        : conditional ? "Условие препроцессора не вычисляется"
        : local ? "Локальный заголовок по указанному пути не подтверждён"
        : "Путь заголовка вычисляется препроцессором",
    }];
  });
}

function unparenthesized(node: Node | null) {
  while (node?.type === "parenthesized_expression") node = node.namedChildren.find((child) => child.type !== "comment") ?? null;
  return node;
}

function phpIncludes(root: Node, path: string): StaticReference[] {
  const kinds = ["include_expression", "include_once_expression", "require_expression", "require_once_expression"];
  return root.descendantsOfType(kinds).map((node) => {
    const expr = unparenthesized(node.namedChildren.find((child) => child.type !== "comment") ?? null);
    let suffix: string | null = null;
    if (expr?.type === "binary_expression" && expr.childForFieldName("operator")?.type === ".") {
      const base = unparenthesized(expr.childForFieldName("left"));
      const literal = unparenthesized(expr.childForFieldName("right"));
      if (base?.type === "name" && base.text.toUpperCase() === "__DIR__" && literal
        && ["string", "encapsed_string"].includes(literal.type)
        && literal.namedChildren.every((child) => child.type === "string_content")) {
        suffix = simpleString(literal);
      }
    }
    const local = suffix?.startsWith("/") ? suffix.slice(1) : null;
    return {
      ...anchor(node), kind: "loads", label: "Подключает PHP-файл" + (local ? " из __DIR__/" + local : ""),
      target: fileTarget(path, local),
      reason: local ? "Локальный PHP-файл по указанному пути не подтверждён"
        : "Путь подключения не задан литералом относительно __DIR__",
    };
  });
}

function bashSourceSuffix(arg: Node | undefined) {
  if (arg?.type !== "string" || arg.namedChildCount !== 2) return null;
  const [substitution, suffix] = arg.namedChildren;
  if (substitution.type !== "command_substitution" || substitution.namedChildCount !== 1
    || suffix.type !== "string_content" || !suffix.text.startsWith("/") || suffix.text.includes("\\")) return null;
  const dirname = substitution.firstNamedChild!;
  if (dirname.type !== "command" || dirname.childForFieldName("name")?.text !== "dirname") return null;
  const args = dirname.childrenForFieldName("argument");
  if (dirname.namedChildCount !== args.length + 1 || !(args.length === 1 || (args.length === 2 && args[0].text === "--"))) return null;
  return args.at(-1)?.text === '"${BASH_SOURCE[0]}"' ? suffix.text.slice(1) : null;
}

function bashSources(root: Node, path: string): StaticReference[] {
  const shebang = root.firstNamedChild?.type === "comment" ? root.firstNamedChild.text : "";
  const bash = !shebang.startsWith("#!") || hasBashShebang(shebang);
  const shadowed = new Set<string>();
  const first = root.namedChildren.find(node => {
    if (node.type === "function_definition") {
      const name = node.childForFieldName("name");
      if (name) shadowed.add(name.text);
      return false;
    }
    return node.type !== "comment" && (node.type !== "command" || shadowed.has("set")
      || !/^set[ \t]+-(?:[eu]+|[eu]*o[ \t]+pipefail)$/u.test(node.text));
  });
  return root.descendantsOfType("command").flatMap((cmd): StaticReference[] => {
    const name = cmd.childForFieldName("name")?.text;
    if (name !== "source" && name !== ".") return [];
    // A prior command may change cwd or the meaning of source, even inside another loaded script.
    const [arg] = cmd.childrenForFieldName("argument");
    const proven = (bash || name === ".") && first?.id === cmd.id && cmd.firstNamedChild?.type === "command_name"
      && !shadowed.has(name);
    const literal = arg?.type === "word" && /^[\p{L}\p{N}_./-]+$/u.test(arg.text) ? arg.text
      : arg && ["string", "raw_string"].includes(arg.type) && arg.namedChildren.every(child => child.type === "string_content")
        ? simpleString(arg) : null;
    const candidate = literal ?? (bash && !shadowed.has("dirname") ? bashSourceSuffix(arg) : null);
    const suffix = proven && candidate && !candidate.startsWith("-") ? candidate : null;
    return [{
      ...anchor(cmd), kind: "loads", label: "Подключает Shell-файл" + (suffix ? " " + suffix : ""),
      target: fileTarget(path, suffix), reason: suffix ? "Файл подключения отсутствует по указанному пути"
        : "Основание пути или окружение команды source не установлено",
    }];
  });
}

type TerraformRead = Anchor & { module: string; output: string | null; indexed: boolean; shadowed: boolean };
type TerraformModule = { name: string; source: StaticReference; repeated: boolean };
type TerraformFacts = LanguageFacts & { terraform: { modules: TerraformModule[]; reads: TerraformRead[] } };

function terraformOutputKey(directory: string, name: string) {
  return JSON.stringify(["terraform-output", directory, name]);
}

function terraformFacts(root: Node, path: string): TerraformFacts {
  const body = root.namedChildren.find((node) => node.type === "body");
  const declarations: Declaration[] = [];
  const modules: TerraformModule[] = [];
  for (const block of body?.namedChildren ?? []) {
    const type = block.firstNamedChild?.text;
    if (block.type !== "block" || !type || !["module", "output", "resource"].includes(type)) continue;
    const header = block.namedChildren.filter((node) => node.type === "identifier" || node.type === "string_lit");
    if (header.length !== (type === "resource" ? 3 : 2)) continue;
    const names = header.slice(1).map(node => node.type === "identifier" ? node.text : simpleString(node));
    if (names.some(name => !name)) continue;
    const label = names.join(".");
    if (!label) continue;
    if (type === "output") {
      declarations.push({ ...anchor(block), kind: "field", name: label, key: terraformOutputKey(posix.dirname(path), label) });
      continue;
    }
    declarations.push({ ...anchor(block), kind: type === "module" ? "class" : "field", name: label });
    if (type === "resource") continue;
    const attributes = block.namedChildren.find((node) => node.type === "body")?.namedChildren
      .filter((node) => node.type === "attribute") ?? [];
    const sources = attributes.filter(node => node.firstNamedChild?.text === "source");
    const source = sources[0];
    const expression = source?.namedChildren.find((node) => node.type === "expression");
    const literal = expression?.firstNamedChild?.firstNamedChild;
    const raw = sources.length === 1 && expression?.namedChildCount === 1 && literal?.type === "string_lit"
      ? simpleString(literal) : null;
    const directory = raw && /^(?:\.\/|\.\.\/)/u.test(raw) && !/[?#]|\$\{|%\{/u.test(raw) ? relativeToFile(path, raw) : null;
    const external = raw !== null && !/\s|\$\{|%\{/u.test(raw) && /^(?:[a-z][\w+-]*::|https?:\/\/|ssh:\/\/|git@|[\w.-]+\/[\w.-]+\/[\w.-]+)/iu.test(raw)
      && !/^(?:\.\.?\/|\/)/u.test(raw);
    modules.push({
      name: label,
      source: {
        ...anchor(source ?? block), kind: "loads", label: "Подключает модуль " + label.slice(0, 160),
        ...(external && raw && { external, reference: raw }),
        target: directory !== null ? { kind: "directory", path: directory } : null,
        reason: directory !== null ? "Каталог локального модуля отсутствует в снимке"
          : "Для модуля не установлен единственный буквальный локальный source",
      },
      repeated: attributes.some(node => ["count", "for_each"].includes(node.firstNamedChild?.text ?? "")),
    });
  }
  return { declarations, references: modules.map(module => module.source), terraform: { modules, reads: terraformReads(root) } };
}

function terraformReads(root: Node): TerraformRead[] {
  function next(node: Node | null) {
    let sibling = node?.nextNamedSibling ?? null;
    while (sibling?.type === "comment") sibling = sibling.nextNamedSibling;
    return sibling;
  }
  function isShadowed(variable: Node) {
    for (let child = variable, parent = child.parent; parent; child = parent, parent = child.parent) {
      const start = parent.type === "template_for" ? "template_for_start"
        : parent.type === "for_tuple_expr" || parent.type === "for_object_expr" ? "for_intro" : null;
      if (!start) continue;
      const intro = parent.namedChildren.find(node => node.type === start);
      if (intro?.id !== child.id && intro?.namedChildren.some(node => node.type === "identifier" && node.text === "module")) return true;
    }
    return false;
  }
  return root.descendantsOfType("variable_expr").flatMap((base) => {
    if (base.firstNamedChild?.text !== "module") return [];
    const module = next(base);
    if (module?.type !== "get_attr" || !module.firstNamedChild) return [];
    const step = next(module);
    const indexed = step?.type === "index" || step?.type === "splat";
    const output = indexed ? next(step) : step;
    if (output?.type !== "get_attr" && !indexed) return [];
    const name = output?.type === "get_attr" ? output.firstNamedChild?.text ?? null : null;
    return [{ ...anchor(base), endLine: anchor(output ?? step ?? module).endLine, module: module.firstNamedChild.text,
      output: name, indexed, shadowed: isShadowed(base) }];
  });
}

export function resolveTerraformReads(files: readonly ExtractedFile[]) {
  const modules = new Map<string, { path: string; module: TerraformModule } | null>();
  const uncertain = new Set<string>();
  const moduleKey = (directory: string, name: string) => JSON.stringify([directory, name]);
  function terraform(file: ExtractedFile) {
    return file.languageFacts && "terraform" in file.languageFacts ? file.languageFacts as TerraformFacts : null;
  }
  for (const file of files) {
    const path = file.coverage.path;
    const directory = posix.dirname(path);
    if (/\.tf\.json$/iu.test(path) || /(?:^|\/)(?:override|[^/]+_override)\.tf$/iu.test(path)
      || (/\.tf$/iu.test(path) && file.coverage.status !== "analyzed")) uncertain.add(directory);
    for (const module of terraform(file)?.terraform.modules ?? []) {
      const key = moduleKey(directory, module.name);
      modules.set(key, modules.has(key) ? null : { path, module });
    }
  }
  for (const file of files) {
    const facts = terraform(file);
    if (!facts) continue;
    const directory = posix.dirname(file.coverage.path);
    for (const module of facts.terraform.modules) {
      if (modules.get(moduleKey(directory, module.name)) !== null) continue;
      module.source.target = null;
      module.source.external = false;
      module.source.reason = "Имя модуля Terraform не установлено однозначно";
    }
    for (const read of facts.terraform.reads) {
      const module = modules.get(moduleKey(directory, read.module));
      const source = module?.module.source;
      if (source?.external && !read.shadowed) continue;
      const target = source?.target?.kind === "directory" ? source.target.path : null;
      const label = "Читает выход module." + read.module + (read.output ? "." + read.output : "");
      let reason: string;
      let key: string | null = null;
      let evidence: PhysicalRange[] | undefined;
      if (read.shadowed) reason = "Имя module переопределено переменной цикла Terraform";
      else if (read.indexed || module?.module.repeated || !read.output) reason = "Индексированное обращение к модулю Terraform не разрешается";
      else if (!module) reason = "Имя модуля Terraform не установлено однозначно";
      else if (target === null) reason = "Источник модуля Terraform не подтверждён как локальный";
      else if (uncertain.has(directory) || uncertain.has(target)) reason = "Конфигурация каталога Terraform не установлена полностью";
      else {
        key = terraformOutputKey(target, read.output);
        evidence = [{ path: module.path, startLine: source!.line, endLine: source!.endLine }];
        reason = "Выход модуля Terraform отсутствует в снимке";
      }
      facts.references.push({ ...read, kind: "reads", label, reason, evidence,
        target: key === null ? null : { kind: "declaration", key } });
    }
  }
}

export function readLiteralDependencies(language: string, root: Node, path: string,
  sources: ReadonlyMap<string, { text: string | null }> = new Map()): LanguageFacts {
  if (language === "c" || language === "cpp") {
    const guard = cIncludeGuard(root);
    return { declarations: cDeclarations(guard ?? root), references: cIncludes(root, path, guard) };
  }
  if (language === "php") {
    const facts = readPhpFacts(root, path, sources);
    return { declarations: facts.declarations, references: [...phpIncludes(root, path), ...facts.references] };
  }
  if (language === "bash") {
    const facts = readBashFunctions(root);
    facts.references.push(...bashSources(root, path));
    return facts;
  }
  if (language === "hcl" && posix.extname(path).toLowerCase() === ".tf") {
    return terraformFacts(root, path);
  }
  return { declarations: [], references: [], coverageReason: "Синтаксис HCL, ссылки на модули Terraform разбираются в файлах .tf" };
}
