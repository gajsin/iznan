import { createHash, randomUUID } from "node:crypto";
import type { BrowserSnapshot } from "../../src/domain/project.js";
import { fixtureZip } from "./zip.js";
import type { ZipFixtureEntry } from "./zip.js";

function folder(name: string, count: number): ZipFixtureEntry[] {
  return Array.from({ length: count }, (_, index) => {
    let text = `export const value${index} = ${index};\n`;
    if (index === 0) {
      text = 'import { helper } from "./file1.js";\nexport function run(){return helper()}\n'
        + `// ${"длинная строка ".repeat(34)}\n` + "// строка для пагинации\n".repeat(165);
      if (name === "ten") text += 'import "./file1";\n';
    } else if (index === 1) {
      text = (name === "ten" ? 'import "./file2.js";\n' : "") + "export function helper(){return 1}\n";
    }
    return { name: `workspace/${name}/file${index}.js`, text };
  });
}

export const designUiZip = fixtureZip([
  ...folder("nine", 9),
  ...folder("ten", 10),
  ...folder("many", 13),
  { name: `workspace/core/deep/layer/${"длинная-папка-".repeat(7)}files/code.js`, text: "export function go(){return 1}\n" },
  { name: "workspace/empty.bin", bytes: Buffer.from([0, 0xff]) },
  { name: "workspace/schema.sql", text: "CREATE TABLE records (id INTEGER);\n" },
  { name: "workspace/api.py", text: "import json\n" },
  { name: "workspace/web/index.html", text: '<script type="module" src="./main.js"></script>' },
  { name: "workspace/web/main.js", text: "function render() {}\n" },
]);

export function legacyHttpSnapshot(): BrowserSnapshot {
  const client = "legacy/client.js";
  const server = "legacy/server.py";
  const endpoint = "service:legacy/record";
  const files = [
    { path: client, text: 'fetch("/record", { method: "POST" });' },
    { path: server, text: "def do_POST(self): pass" },
  ];
  const evidence = files.map(({ path }) => ({ id: "source:" + path + ":1:1", path, startLine: 1, endLine: 1, source: "code" as const }));
  return { files, project: {
      id: randomUUID(), snapshotId: randomUUID(), createdAt: 0, extractorVersion: "13",
      name: "Прежний снимок HTTP", sha256: createHash("sha256").update(files[0].text).digest("hex"),
      map: {
        nodes: [
          { id: "file:" + client, name: "client.js", path: client, kind: "file", evidenceIds: [evidence[0].id] },
          { id: "file:" + server, name: "server.py", path: server, kind: "file", evidenceIds: [evidence[1].id] },
          { id: endpoint, name: "POST /record", path: server, kind: "service", evidenceIds: [evidence[1].id] },
        ],
        edges: [{ id: "edge:legacy", source: "file:" + client, target: endpoint, kind: "requests",
          label: "POST /record", origin: "static", evidenceIds: evidence.map(item => item.id) }],
        groups: [{ id: "group:legacy", name: "legacy", memberIds: ["file:" + client, "file:" + server, endpoint] }],
        evidence, gaps: [], coverage: files.map(({ path }) => ({ path, status: "analyzed", reason: null })),
      },
    } };
}
