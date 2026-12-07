import type { SourceEvidence, StaticMap } from "./map-schema.js";

export type ProjectSummary = { id: string; name: string; createdAt: number; snapshotId: string };

export type Project = ProjectSummary & {
  sha256: string;
  extractorVersion: string;
  map: StaticMap;
};

export type BrowserSnapshot = {
  project: Project;
  files: { path: string; text: string }[];
};

export type EvidenceFragment = SourceEvidence & {
  lines: string[];
  contextStartLine?: number;
  contextLines?: string[];
};

export function extractEvidence(text: string, evidence: SourceEvidence, context = 0): EvidenceFragment {
  const allLines = text.split(/\r?\n/u);
  const lines = allLines.slice(evidence.startLine - 1, evidence.endLine);
  if (context <= 0) return { ...evidence, lines };

  const pad = Math.min(20, Math.floor(context));
  const contextStartLine = Math.max(1, evidence.startLine - pad);
  const contextEndLine = Math.min(allLines.length, evidence.endLine + pad);
  return { ...evidence, lines, contextStartLine, contextLines: allLines.slice(contextStartLine - 1, contextEndLine) };
}

export function markdownFilename(name: string) {
  const normalized = name.normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/gu, "");
  const stem = [...normalized].slice(0, 64).join("") || "iznan";
  return stem + "-map.md";
}
