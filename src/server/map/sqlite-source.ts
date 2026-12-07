import type { Node } from "web-tree-sitter";
import type { Declaration, LanguageFacts, PhysicalRange, StaticReference } from "./language-facts.js";
import { anchor } from "./source-syntax.js";

type TableName = { name: string; schema: string | null };
type TableDeclaration = Declaration & { key: string; conditional: boolean };
type ForeignKey = { owner: TableName | null; source?: TableDeclaration; clause: Node };

const tableLimitation = "Проверяются прямые обращения к таблицам схемы main, объявленным ранее в том же SQL-файле";
const writes = new Set(["insert_statement", "update_statement", "delete_statement"]);

function foldName(name: string) {
  return name.replace(/[A-Z]/gu, (letter) => letter.toLowerCase());
}

function identifier(node: Node | null) {
  if (node?.type === "identifier") return node.text;
  if (node?.type !== "quoted_identifier" && node?.type !== "string_literal") return null;
  const delimiter = node.text[0];
  const value = node.text.slice(1, -1);
  return (delimiter === "[" ? value : value.replaceAll(delimiter.repeat(2), delimiter)) || null;
}

function tableName(table: Node | null | undefined): TableName | null {
  if (table?.type !== "qualified_table_name") return null;
  const name = identifier(table.childForFieldName("name"));
  const qualifier = table.childForFieldName("schema");
  const schema = identifier(qualifier);
  if (!name || qualifier && !schema) return null;
  return { name, schema: schema && foldName(schema) };
}

function foreignKeyClauses(statement: Node) {
  const constraints = [
    ...statement.childrenForFieldName("column").flatMap((column) => column.childrenForFieldName("constraint")),
    ...statement.childrenForFieldName("constraint"),
  ];
  return constraints
    .map((constraint) => constraint.namedChildren.find((child) => child.type === "foreign_key_clause"))
    .filter((clause): clause is Node => clause !== undefined);
}

function foreignKeyReference(fact: ForeignKey, tables: ReadonlyMap<string, TableDeclaration | null>): StaticReference {
  const { owner, source, clause } = fact;
  const name = identifier(clause.childForFieldName("table"));
  const target = name ? tables.get(foldName(name)) : undefined;
  const ownerTable = owner ? tables.get(foldName(owner.name)) : undefined;
  let reason: string | undefined;
  if (owner?.schema && owner.schema !== "main") {
    reason = "Внешний ключ относится к схеме вне main SQLite";
  } else if (target === null || ownerTable === null) {
    reason = "Имя таблицы внешнего ключа SQLite неоднозначно";
  } else if (!source) {
    reason = "Таблица с внешним ключом SQLite не установлена";
  } else if (source.conditional) {
    reason = "Создание таблицы с внешним ключом SQLite условно (IF NOT EXISTS)";
  } else if (!target) {
    reason = "Таблица внешнего ключа не установлена в том же SQL-файле";
  } else if (target.conditional) {
    reason = "Целевая таблица внешнего ключа SQLite объявлена условно (IF NOT EXISTS)";
  }
  return {
    ...anchor(clause.parent ?? clause),
    sourceKey: source?.key,
    kind: "references",
    label: name ? "Внешний ключ → " + name : "Внешний ключ",
    target: reason === undefined && target ? { kind: "declaration", key: target.key } : null,
    reason,
  };
}

export function readSqliteTables(root: Node, path: string): LanguageFacts {
  const declarations: TableDeclaration[] = [];
  const references: StaticReference[] = [];
  const foreignKeys: ForeignKey[] = [];
  const mainTables = new Map<string, TableDeclaration | null>();
  const tempTables = new Map<string, PhysicalRange>();
  const tempDrops = new Map<string, PhysicalRange[]>();
  const range = (statement: Node): PhysicalRange => {
    const { line: startLine, endLine } = anchor(statement);
    return { path, startLine, endLine };
  };
  let coverageReason: string | undefined;
  let knownSchema = true;
  for (const statement of root.namedChildren) {
    if (statement.isExtra) continue;
    if (statement.type === "create_table_statement") {
      const owner = tableName(statement.childForFieldName("name"));
      const temporary = statement.childForFieldName("temporary");
      if (owner && !owner.schema && temporary) owner.schema = "temp";
      let source: TableDeclaration | undefined;
      if (owner) {
        const where = anchor(statement);
        const declaration: TableDeclaration = {
          ...where, name: owner.name, kind: "storage", key: "sqlite:" + path + ":" + where.line + ":" + where.column,
          conditional: statement.children.some(child => child.type === "IF"),
        };
        declarations.push(declaration);
        if (knownSchema && (!owner.schema || owner.schema === "main")) source = declaration;
      }
      if (owner?.schema === "temp") {
        const key = foldName(owner.name);
        if (!tempTables.has(key)) tempTables.set(key, range(statement));
        tempDrops.delete(key);
        coverageReason = tableLimitation;
      } else if (owner && source) {
        const key = foldName(owner.name);
        mainTables.set(key, mainTables.has(key) ? null : source);
      } else {
        knownSchema = false;
        coverageReason = tableLimitation;
      }
      for (const clause of foreignKeyClauses(statement)) foreignKeys.push({ owner, source, clause });
      continue;
    }
    if (statement.type === "drop_table_statement") {
      const table = tableName(statement.childForFieldName("name"));
      if (table) {
        const key = foldName(table.name);
        const shadow = tempTables.get(key);
        if (table.schema === "temp" || !table.schema && shadow) {
          tempTables.delete(key);
          if (shadow) tempDrops.set(key, table.schema ? [range(statement)] : [shadow, range(statement)]);
          continue;
        }
        if (!table.schema || table.schema === "main") {
          // A guarded initial reset supports dump files. A later drop could fail with foreign keys or existing rows.
          if (mainTables.has(key) || !statement.children.some((child) => child.type === "IF")) {
            mainTables.set(key, null);
            coverageReason = tableLimitation;
          }
          continue;
        }
      }
    }
    function addReference(node: Node, table: TableName | null, kind: "reads" | "writes", simple: boolean) {
      const key = table && foldName(table.name);
      const target = simple && knownSchema && table && key && (table.schema === "main" || !table.schema && !tempTables.has(key))
        ? mainTables.get(key)
        : undefined;
      if (!target) coverageReason = tableLimitation;
      const action = kind === "writes" ? "Изменяет " : "Читает ";
      references.push({
        ...anchor(node), kind, label: action + (table ? "таблицу " + table.name : "источник SQL"),
        target: target ? { kind: "declaration", key: target.key } : null, reason: target ? undefined : tableLimitation,
        evidence: target && key && !table?.schema ? tempDrops.get(key) : undefined,
      });
    }
    if (writes.has(statement.type)) {
      const target = statement.childForFieldName("target");
      addReference(target ?? statement, tableName(target), "writes", true);
    } else if (statement.type === "select_statement") {
      for (const from of statement.childrenForFieldName("from")) {
        const source = from.childForFieldName("source");
        const table = tableName(source?.namedChildren.find(child => child.type === "qualified_table_name"));
        const simple = !statement.childForFieldName("with") && !statement.childForFieldName("compound_operator")
          && !from.childForFieldName("join") && !source?.children.some(child => child.type === "(");
        addReference(from, table, "reads", simple);
      }
    } else if (statement.type !== "create_index_statement") {
      knownSchema = false;
      coverageReason = tableLimitation;
    }
  }
  references.push(...foreignKeys.map((fact) => foreignKeyReference(fact, mainTables)));
  return { declarations, references, coverageReason };
}
