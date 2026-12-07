import { expect, it } from "vitest";
import { languageForPath } from "../src/domain/languages.js";
import { staticMapSchema } from "../src/domain/map-schema.js";
import { importTestProject } from "./fixtures/import-project.js";
import type { ZipFixtureEntry } from "./fixtures/zip.js";

type LanguageCase = {
  language: string;
  source: string;
  text: string;
  files: ZipFixtureEntry[];
  local: [path: string, stringLine: number];
  gap: number;
  external?: [reference: string, line: number];
  declaration?: [name: string, line: number];
};

const cases: LanguageCase[] = [
  { language: "JavaScript", source: "main.cjs", text: "require('./lib');\nrequire('node:fs');\nrequire('./missing');\nconst run = () => 1;",
    files: [{ name: "lib.js", text: "module.exports = 1;" }], local: ["lib.js", 1], external: ["node:fs", 2], gap: 3, declaration: ["run", 4] },
  { language: "TypeScript", source: "main.tsx", text: "import './lib';\nimport 'react';\nimport './missing';\nexport function View() { return <div />; }",
    files: [{ name: "lib.ts", text: "export function lib() {}" }], local: ["lib.ts", 1], external: ["react", 2], gap: 3, declaration: ["View", 4] },
  { language: "Python", source: "main.py", text: "from scripts import query as scenario\nimport json\nfrom . import missing\ndef run(): pass",
    files: [{ name: "scripts/query.py", text: "def run(): pass" }], local: ["scripts/query.py", 1], external: ["json", 2], gap: 3, declaration: ["run", 4] },
  { language: "HTML", source: "index.html", text: '<script src="./lib.js"></script>\n<link rel="stylesheet" href="//host.test/a.css">\n<script src="/missing.js"></script>',
    files: [{ name: "lib.js", text: "" }], local: ["lib.js", 1], external: ["//host.test/a.css", 2], gap: 3 },
  { language: "Go", source: "main.go", text: 'package main\nimport "example.org/demo/lib"\nimport "fmt"\nimport "example.org/demo/missing"\nfunc Start() {}',
    files: [{ name: "go.mod", text: "module example.org/demo\n" }, { name: "lib/lib.go", text: "package lib\ntype T struct {}" }],
    local: ["lib", 2], external: ["fmt", 3], gap: 4, declaration: ["Start", 5] },
  { language: "Rust", source: "src/lib.rs", text: "mod worker;\nuse std::io;\nmod missing;\npub fn run() {}",
    files: [{ name: "src/worker.rs", text: "pub struct Task;" }], local: ["src/worker.rs", 1], external: ["std::io", 2], gap: 3, declaration: ["run", 4] },
  { language: "C", source: "main.c", text: '#include "api.h"\n#include <stdio.h>\n#include HEADER\nint run() { return 0; }',
    files: [{ name: "api.h", text: "int run();" }], local: ["api.h", 1], external: ["<stdio.h>", 2], gap: 3, declaration: ["run", 4] },
  { language: "C++", source: "main.cpp", text: '#include "api.hpp"\n#include <vector>\n#include "missing.hpp"\nclass View {};',
    files: [{ name: "api.hpp", text: "class Api {};" }], local: ["api.hpp", 1], external: ["<vector>", 2], gap: 3, declaration: ["View", 4] },
  { language: "C#", source: "Main.cs", text: "using Local.Api;\nusing System;\nusing Alias = Ambiguous.Type;\nclass App {}",
    files: [{ name: "lib/Api.cs", text: "namespace Local.Api; class Api {}" },
      { name: "a/Dup.cs", text: "namespace Ambiguous; class Type {}" }, { name: "b/Dup.cs", text: "namespace Ambiguous { class Type {} }" }],
    local: ["lib/Api.cs", 1], external: ["System", 2], gap: 3, declaration: ["App", 4] },
  { language: "Java", source: "Main.java", text: "import demo.Api;\nimport java.util.List;\nimport overlap.Duplicate;\nclass Main {}",
    files: [{ name: "demo/Api.java", text: "package demo; class Api {}" }, ...["a", "b"].map(dir =>
      ({ name: dir + "/Duplicate.java", text: "package overlap; class Duplicate {}" }))],
    local: ["demo/Api.java", 1], external: ["java.util.List", 2], gap: 3, declaration: ["Main", 4] },
  { language: "Kotlin", source: "Main.kt", text: "import demo.Api\nimport kotlin.math.PI\nimport overlap.duplicate\nfun run() {}",
    files: [{ name: "demo/Api.kt", text: "package demo\ninterface Api {}" }, ...["a", "b"].map(dir =>
      ({ name: dir + "/Dup.kt", text: "package overlap\nfun duplicate() {}" }))],
    local: ["demo/Api.kt", 1], external: ["kotlin.math.PI", 2], gap: 3, declaration: ["run", 4] },
  { language: "Swift", source: "Main.swift", text: "import Local\nimport Foundation\nimport Duplicate\nfunc run() {}",
    files: [{ name: "a/Sources/Local/Api.swift", text: "struct Api {}" }, ...["a", "b"].map(dir =>
      ({ name: dir + "/Sources/Duplicate/Api.swift", text: "struct Api {}" }))],
    local: ["a/Sources/Local", 1], external: ["Foundation", 2], gap: 3, declaration: ["run", 4] },
  { language: "PHP", source: "Main.php", text: "<?php\nuse Local\\Api;\nuse Other\\Client;\nuse Local\\Missing;\nfunction run() {}",
    files: [{ name: "composer.json", text: JSON.stringify({ autoload: { "psr-4": { "Local\\": "src/" } } }) },
      { name: "src/Api.php", text: "<?php namespace Local; class Api {}" }],
    local: ["src/Api.php", 2], external: ["Other\\Client", 3], gap: 4, declaration: ["run", 5] },
  { language: "Ruby", source: "main.rb", text: "require_relative 'lib'\nrequire 'json'\nrequire_relative 'missing'\ndef run; end",
    files: [{ name: "lib.rb", text: "class Api; end" }], local: ["lib.rb", 1], external: ["json", 2], gap: 3, declaration: ["run", 4] },
  { language: "Shell", source: "main.sh", text: 'source ./lib.sh\n. "$missing"\nrun() { :; }',
    files: [{ name: "lib.sh", text: ":" }], local: ["lib.sh", 1], gap: 2, declaration: ["run", 3] },
  { language: "Terraform / HCL", source: "main.tf", text: 'module "local" { source = "./lib" }\nmodule "remote" { source = "hashicorp/consul/aws" }\nmodule "missing" { source = "./missing" }\noutput "value" { value = module.local.value }',
    files: [{ name: "lib/main.tf", text: 'output "value" { value = 1 }' }], local: ["lib", 1], external: ["hashicorp/consul/aws", 2],
    gap: 3, declaration: ["value", 4] },
  { language: "SQL", source: "schema.sql", text: "CREATE TABLE accounts (id INTEGER);\nSELECT * FROM accounts;\nSELECT * FROM missing;",
    files: [], local: ["schema.sql", 2], gap: 3, declaration: ["accounts", 1] },
];

it.each(cases)("$language сохраняет объявления, зависимости и физические строки в SQLite", async test => {
  const { project: { map }, evidence } = await importTestProject([{ name: test.source, text: test.text }, ...test.files]);
  expect(languageForPath(test.source)).toBe(test.language);
  expect(staticMapSchema.safeParse(map).success).toBe(true);
  expect(map.coverage).toContainEqual(expect.objectContaining({ path: test.source, status: "analyzed" }));
  const target = new Map(map.nodes.map(node => [node.id, node.path]));
  const sourceLine = (entry: { evidenceIds: string[] }) => {
    const found = evidence(entry.evidenceIds[0]);
    expect(found).toMatchObject({ path: test.source });
    expect(found?.lines[0]).toBe(test.text.split("\n")[(found?.startLine ?? 0) - 1]);
    return found?.startLine;
  };
  expect(map.edges.map(edge => [target.get(edge.target), sourceLine(edge)])).toContainEqual(test.local);
  expect(map.edges.map(sourceLine)).not.toContain(test.gap);
  expect(map.gaps.map(sourceLine)).toEqual([test.gap]);
  // The supported Shell and SQL forms only refer to local files or declarations.
  expect(map.externals?.map(item => [item.reference, sourceLine(item)])).toEqual(test.external ? [test.external] : []);
  expect([...map.edges, ...map.gaps, ...map.externals ?? []].map(item => item.kind)).not.toContain("calls");
  if (test.declaration) {
    const declarations = map.nodes.filter(node => node.path === test.source && !["file", "directory"].includes(node.kind));
    expect(declarations.map(node => [node.name, sourceLine(node)])).toContainEqual(test.declaration);
  }
});
