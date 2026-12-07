import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createParserFor, GrammarUnavailable } from "../src/server/map/grammar.js";
import { importTestProject } from "./fixtures/import-project.js";

it("загружает грамматики использованных языков и повторяет загрузку после ошибки", async () => {
  const installed = new Set(["javascript", "python"]);
  const requested: string[] = [];
  const grammars = join(process.cwd(), "vendor", "understand-anything", "grammars");
  const parse = createParserFor(async (name) => {
    requested.push(name);
    if (!installed.has(name)) throw new Error("Грамматика недоступна.");
    return readFile(join(grammars, `tree-sitter-${name}.wasm`));
  });
  const { project: { map }, evidence } = await importTestProject([
    { name: "a.js", text: "export function run() {}" },
    { name: "b.py", text: "def run(): pass" },
    { name: "c.unknown", text: "local text" },
  ], parse);
  expect(requested.toSorted()).toEqual(["javascript", "python"]);
  expect(map.coverage.map(({ status }) => status)).toEqual(["analyzed", "analyzed", "unsupported"]);
  const source = map.nodes.find(({ path }) => path === "c.unknown")!.evidenceIds[0];
  expect(evidence(source)?.lines).toEqual(["local text"]);

  const ts = [{ name: "a.ts", text: "export const answer: number = 42" }];
  const missing = importTestProject(ts, parse);
  await expect(missing).rejects.toThrow(GrammarUnavailable);
  await expect(missing).rejects.toThrow("Не удалось загрузить грамматику typescript.");
  installed.add("typescript");
  const { project: repaired } = await importTestProject(ts, parse);
  expect(repaired.map.coverage[0].status).toBe("analyzed");
  expect(requested.filter((name) => name === "typescript")).toHaveLength(2);
});
