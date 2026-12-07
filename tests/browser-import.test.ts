import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { buildBrowserSnapshot } from "../src/browser/import-snapshot.js";
import { parserFor } from "../src/server/map/grammar.node.js";
import { exampleEntries, fixtureZip } from "./fixtures/zip.js";

function importArchive(bytes: Buffer) {
  const file = new File([new Uint8Array(bytes)], "test.zip", { type: "application/zip" });
  return buildBrowserSnapshot(file, "Тестовый проект", parserFor);
}

it("браузерный ZIP-адаптер хранит читаемые исходники и записывает контрольную сумму архива", async () => {
  const entries = [
    ...exampleEntries,
    { name: "проект/пустая/", mode: 0o040755 },
    { name: "проект/.env", text: "NOT_PERSISTED=test" },
    { name: "проект/запись.bin", bytes: Buffer.from([0xff, 0x00]) },
    { name: "проект/заметки.txt", text: "Доступно в инспекторе" },
  ];
  const bytes = fixtureZip(entries);
  const { project, files } = await importArchive(bytes);
  expect(project.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  expect(project.map.emptyDirectories).toEqual(["проект/пустая"]);
  expect(project.map.coverage).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: "проект/.env", status: "skipped" }),
    expect.objectContaining({ path: "проект/запись.bin", status: "skipped" }),
  ]));
  expect(files.map(({ path }) => path).sort()).toEqual([
    ...exampleEntries.map(({ name }) => name), "проект/заметки.txt",
  ].sort());
});

it("браузерный ZIP-адаптер отклоняет несовместимые пути, особые файлы и повреждённые записи", async () => {
  const cases = [
    readFileSync("tests/fixtures/unsafe-path.zip"),
    fixtureZip([{ name: "absolute.js", localName: "/bsolute.js", text: "a" }]),
    fixtureZip([{ name: "root/CON.js", text: "a" }]),
    fixtureZip([{ name: "root/a.js", text: "a" }, { name: "root/A.js", text: "b" }]),
    fixtureZip([{ name: "root/a.js", text: "a" }, { name: "root/a.js/child", text: "b" }]),
    fixtureZip([{ name: "only/folders/", mode: 0o040755 }]),
    fixtureZip([{ name: "safe.xyz", text: "value" }, { name: "root/CON/", mode: 0o040755 }]),
    fixtureZip([{ name: "alias", text: "main.js", mode: 0o120777 }]),
    fixtureZip([{ name: "size.js", text: "a", deflate: true, declaredSize: 2 }]),
    fixtureZip([{ name: "crc.js", text: "a", checksum: 0 }]),
  ];
  for (const archive of cases) await expect(importArchive(archive)).rejects.toMatchObject({ code: "invalid_zip" });
});
