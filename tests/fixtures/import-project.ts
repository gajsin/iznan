import { buildBrowserSnapshot } from "../../src/browser/import-snapshot.js";
import { extractEvidence } from "../../src/domain/project.js";
import { parserFor } from "../../src/server/map/grammar.node.js";
import { fixtureZip, type ZipFixtureEntry } from "./zip.js";

export async function importTestProject(entries: ZipFixtureEntry[], parse = parserFor) {
  const zip = new Blob([new Uint8Array(fixtureZip(entries))]);
  const { project, files } = await buildBrowserSnapshot(zip, "Тестовый проект", parse);
  return {
    project,
    evidence(id: string) {
      const span = project.map.evidence.find((item) => item.id === id);
      if (!span) return null;
      const source = files.find(({ path }) => path === span.path);
      return source ? extractEvidence(source.text, span) : null;
    },
  };
}
