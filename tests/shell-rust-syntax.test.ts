import { expect, it } from "vitest";
import { importTestProject } from "./fixtures/import-project.js";

it("открывает Rust-модуль, когда raw используется как имя в заимствовании", async () => {
  const result = await importTestProject([
    { name: "src/lib.rs", text: "mod part;\nfn f(raw: &str) { let x = &raw.trim(); }" },
    { name: "src/part.rs", text: "pub fn ok() {}" },
    { name: "invalid.rs", text: "fn bad(raw: &str) { let x = &raw.; }" },
  ]);
  expect(result.project.map.coverage).toContainEqual({ path: "src/lib.rs", status: "analyzed", reason: null });
  expect(result.project.map.coverage).toContainEqual(expect.objectContaining({ path: "invalid.rs", status: "syntax-error" }));
  const edge = result.project.map.edges.find(e => e.source === "file:src/lib.rs" && e.target === "file:src/part.rs");
  expect(result.evidence(edge!.evidenceIds[0])?.lines).toEqual(["mod part;"]);
});

it("сохраняет отдельные ошибки Rust на токене ~ в шаблоне и теле макроса", async () => {
  const result = await importTestProject([
    { name: "src/lib.rs", text: "mod pattern;\nmod body;" },
    { name: "src/pattern.rs", text: "use crate::body;\nmacro_rules! check { (~) => {}; }" },
    { name: "src/body.rs", text: "use crate::pattern;\nmacro_rules! emit { () => { check!((~)); }; }" },
  ]);
  for (const path of ["src/pattern.rs", "src/body.rs"]) {
    expect(result.project.map.coverage).toContainEqual({ path, status: "syntax-error", reason: "Грамматика не разобрала код со строки 2." });
  }
  expect(result.project.map.edges.map((edge) => [edge.source, edge.target])).toEqual([
    ["file:src/lib.rs", "file:src/pattern.rs"],
    ["file:src/lib.rs", "file:src/body.rs"],
  ]);
});

it("проходит из Rust use crate к вложенному файлу модуля и отделяет внешний крейт", async () => {
  const { project: { map }, evidence } = await importTestProject([
    { name: "src/lib.rs", text: "mod worker;\nmod facade;" },
    { name: "src/worker.rs", text: "mod nested;" },
    { name: "src/worker/nested.rs", text: "pub struct Task;" },
    { name: "src/facade.rs", text: "use crate::worker::nested::Task;\nuse serde::Serialize;\nuse crate::missing::Item;" },
  ]);
  const from = (entry: { source: string }) => entry.source === "file:src/facade.rs";
  const relations = map.edges.filter(from);
  expect(relations.map(edge => edge.target)).toEqual(["file:src/worker/nested.rs"]);
  expect(relations[0].evidenceIds.map(id => evidence(id)?.lines[0])).toEqual([
    "use crate::worker::nested::Task;", "mod worker;", "mod nested;",
  ]);
  expect(map.gaps.filter(from).map(gap => evidence(gap.evidenceIds[0])?.startLine)).toEqual([3]);
  expect(map.externals?.filter(from).map(item => [evidence(item.evidenceIds[0])?.startLine, item.reference])).toEqual([[2, "serde::Serialize"]]);
});

it("читает Bash с однострочными комментариями в обратных кавычках", async () => {
  const load = 'source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"';
  const notes = ["echo ok `# annotation (with spaces)`", "echo 'literal `# quoted`'", 'echo "`# also a comment`"'];
  const result = await importTestProject([
    { name: "tool.sh", text: ["#!/bin/bash", load, ...notes].join("\n") },
    { name: "lib.sh", text: "#!/bin/bash" },
    { name: "broken.sh", text: [notes[0], "if true; then"].join("\n") },
    { name: "unclosed.sh", text: "echo ok `# unfinished" },
  ]);
  const { map } = result.project;
  expect(map.coverage).toContainEqual({ path: "tool.sh", status: "analyzed", reason: null });
  for (const path of ["broken.sh", "unclosed.sh"]) {
    expect(map.coverage).toContainEqual(expect.objectContaining({ path, status: "syntax-error" }));
  }
  const [edge] = map.edges.filter(e => e.source === "file:tool.sh");
  expect(edge?.target).toBe("file:lib.sh");
  expect(result.evidence(edge.evidenceIds[0])?.lines).toEqual([load]);
});
