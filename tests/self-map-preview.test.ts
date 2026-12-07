import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { parserFor } from "../src/server/map/grammar.node.js";
import { buildStaticMap } from "../src/server/map/static-map.js";
import { METHOD_STEPS, SELF_MAP_SCENARIOS, SELF_MAP_SNIPPETS } from "../src/ui/self-map-preview.js";

const FORBIDDEN_COPY = /Аудит по сценарию|OpenAI|Вывод модели|сценарии и план улучшений/u;

it("сохраняет целостность ссылок и точное совпадение строк с реальными файлами IZNAN", async () => {
  expect(SELF_MAP_SCENARIOS.length).toBeGreaterThanOrEqual(3);
  expect(METHOD_STEPS.length).toBeGreaterThanOrEqual(4);

  const referencedPaths = new Set<string>();
  for (const scenario of SELF_MAP_SCENARIOS) {
    const nodeIds = new Set(scenario.nodes.map((node) => node.id));
    const edgeIds = new Set(scenario.edges.map((edge) => edge.id));
    expect(edgeIds.has(scenario.defaultEdgeId)).toBe(true);

    for (const node of scenario.nodes) {
      referencedPaths.add(node.path);
      const snippet = SELF_MAP_SNIPPETS[node.snippetKey];
      expect(snippet, `Missing snippet for node ${node.id}`).toBeDefined();
      expect(snippet.lines.some((line) => line.n === snippet.highlightLine)).toBe(true);
    }

    for (const edge of scenario.edges) {
      expect(nodeIds.has(edge.from), `Unknown edge.from ${edge.from}`).toBe(true);
      expect(nodeIds.has(edge.to), `Unknown edge.to ${edge.to}`).toBe(true);
      expect(nodeIds.has(edge.focusNodeId), `Unknown focusNodeId ${edge.focusNodeId}`).toBe(true);
      const snippet = SELF_MAP_SNIPPETS[edge.snippetKey];
      expect(snippet, `Missing snippet for edge ${edge.id}`).toBeDefined();
      expect(snippet.lines.some((line) => line.n === snippet.highlightLine)).toBe(true);
    }
  }

  for (const step of METHOD_STEPS) {
    const snippet = SELF_MAP_SNIPPETS[step.snippetKey];
    expect(snippet, `Missing snippet for method step ${step.id}`).toBeDefined();
    expect(snippet.lines.some((line) => line.n === snippet.highlightLine)).toBe(true);
  }

  for (const [key, snippet] of Object.entries(SELF_MAP_SNIPPETS)) {
    expect(snippet.title).not.toMatch(FORBIDDEN_COPY);
    const sourceLines = readFileSync(resolve(process.cwd(), snippet.path), "utf8").replace(/\r\n/gu, "\n").split("\n");
    for (const line of snippet.lines) {
      expect(line.text).not.toMatch(FORBIDDEN_COPY);
      expect(
        (sourceLines[line.n - 1] ?? "").trim(),
        `Snippet "${key}" line ${line.n} in ${snippet.path} drifted from repository source`,
      ).toBe(line.text.trim());
    }
  }

  // Verify every preview edge truly exists in a real buildStaticMap() run on IZNAN's own files.
  const sources = [...referencedPaths].map((path) => ({
    path,
    text: readFileSync(resolve(process.cwd(), path), "utf8"),
  }));
  const realMap = await buildStaticMap(sources, [], parserFor);
  const realNodes = new Map(realMap.nodes.map((node) => [node.id, node]));
  const realEvidence = new Map(realMap.evidence.map((ev) => [ev.id, ev]));

  for (const scenario of SELF_MAP_SCENARIOS) {
    const byId = new Map(scenario.nodes.map((node) => [node.id, node]));
    for (const node of scenario.nodes) {
      const match = /^файл · (\d+) симв\.$/u.exec(node.meta);
      if (!match) continue;
      const realSymbolCount = realMap.nodes.filter(
        (candidate) => candidate.path === node.path && candidate.kind !== "file" && candidate.kind !== "directory",
      ).length;
      expect(
        Number(match[1]),
        `Preview node ${scenario.id}/${node.id} meta "${node.meta}" drifted from real buildStaticMap() symbol count ${realSymbolCount}`,
      ).toBe(realSymbolCount);
    }
    for (const edge of scenario.edges) {
      const from = byId.get(edge.from)!;
      const to = byId.get(edge.to)!;
      const snippet = SELF_MAP_SNIPPETS[edge.snippetKey];
      const matched = realMap.edges.some((candidate) => {
        if (candidate.kind !== edge.kind) return false;
        const sourceNode = realNodes.get(candidate.source);
        const targetNode = realNodes.get(candidate.target);
        const matchesEndpoints = edge.kind === "references"
          ? sourceNode?.name === from.label && targetNode?.name === to.label
          : sourceNode?.path === from.path && targetNode?.path === to.path;
        if (!matchesEndpoints) return false;
        return candidate.evidenceIds.some((id) => {
          const ev = realEvidence.get(id);
          return ev?.path === snippet.path && ev.startLine === snippet.highlightLine;
        });
      });
      expect(matched, `Preview edge ${scenario.id}/${edge.id} (${from.label} -> ${to.label} @ L${snippet.highlightLine}) is not produced by real buildStaticMap()`).toBe(true);
    }
  }
});
