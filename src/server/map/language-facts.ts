import type { Anchor } from "./source-syntax.js";
import type { ProfileCondition } from "../../domain/map-schema.js";

export type PhysicalRange = { path: string; startLine: number; endLine: number };
export type Declaration = Anchor & { name: string; kind: "function" | "class" | "storage" | "field"; key?: string };

export type StaticReference = Anchor & {
  evidence?: PhysicalRange[];
  condition?: ProfileCondition;
  sourceKey?: string;
  kind: "imports" | "loads" | "reads" | "writes" | "references";
  label: string;
  reference?: string;
  external?: boolean;
  target: { kind: "files"; paths: string[] } | { kind: "directory"; path: string }
    | { kind: "declaration"; key: string; asFile?: boolean } | null;
  reason?: string;
};

export type LanguageFacts = {
  declarations: Declaration[];
  references: StaticReference[];
  coverageReason?: string;
};
