import { z } from "zod";

const id = z.string();
const ids = z.array(id);
const text = z.string();
const integer = z.number().int();

const profileConditionSchema = z.strictObject({ scope: text, profiles: z.array(text).min(1) });
export type ProfileCondition = z.infer<typeof profileConditionSchema>;

const sourceEvidenceSchema = z.strictObject({
  id,
  path: text,
  startLine: integer,
  endLine: integer,
  source: z.enum(["code", "config", "test"]),
});

const graphNodeSchema = z.strictObject({
  id,
  kind: z.enum(["file", "function", "class", "field", "service", "storage", "directory"]),
  name: text,
  path: text,
  evidenceIds: ids,
  condition: profileConditionSchema.optional(),
});

const edgeKindSchema = z.enum([
  "imports", "loads", "calls", "reads", "writes", "requests", "triggers", "inherits", "implements", "references",
]);

const graphEdgeSchema = z.strictObject({
  id,
  source: id,
  target: id,
  kind: edgeKindSchema,
  label: text,
  evidenceIds: ids,
  condition: profileConditionSchema.optional(),
  origin: z.literal("static"),
});

const graphGroupSchema = z.strictObject({
  id,
  name: text,
  memberIds: ids,
});

const relationGapSchema = z.strictObject({
  source: id,
  kind: edgeKindSchema,
  reference: text,
  reason: text,
  evidenceIds: ids,
  condition: profileConditionSchema.optional(),
});

const externalDependencySchema = z.strictObject({
  source: id,
  kind: edgeKindSchema,
  reference: text,
  evidenceIds: ids,
});

const fileCoverageSchema = z.strictObject({
  path: text,
  language: text.optional(),
  profiles: z.array(text).optional(),
  status: z.enum(["analyzed", "partial", "unsupported", "syntax-error", "skipped"]),
  reason: text.nullable(),
});

export const staticMapSchema = z.strictObject({
  emptyDirectories: z.array(text).optional(),
  nodes: z.array(graphNodeSchema),
  edges: z.array(graphEdgeSchema),
  groups: z.array(graphGroupSchema),
  evidence: z.array(sourceEvidenceSchema),
  gaps: z.array(relationGapSchema),
  externals: z.array(externalDependencySchema).optional(),
  coverage: z.array(fileCoverageSchema),
});

export type SourceEvidence = z.infer<typeof sourceEvidenceSchema>;
export type GraphNode = z.infer<typeof graphNodeSchema>;
export type GraphEdge = z.infer<typeof graphEdgeSchema>;
export type GraphGroup = z.infer<typeof graphGroupSchema>;
export type FileCoverage = z.infer<typeof fileCoverageSchema>;
export type StaticMap = z.infer<typeof staticMapSchema>;
