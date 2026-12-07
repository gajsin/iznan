import { findExplorerGroup, findGroupForNode } from "../domain/graph.js";
import type { ArchitectureGraph, MapScope } from "../domain/graph.js";
import { hierarchy } from "../domain/hierarchy.js";

export type WorkspaceScopeRequest =
  | { kind: "default" }
  | { kind: "invalid" }
  | { kind: "explicit"; scope: MapScope };

export function parseWorkspaceScope(map: ArchitectureGraph, values: readonly string[]): WorkspaceScopeRequest {
  if (values.length === 0) return { kind: "default" };
  if (values.length !== 1) return { kind: "invalid" };

  const [value] = values;
  if (value === "overview") return { kind: "explicit", scope: { level: "overview" } };
  if (value.startsWith("group:")) {
    const groupId = value.slice("group:".length);
    if (findExplorerGroup(map, groupId)) {
      return { kind: "explicit", scope: { level: "group", groupId } };
    }
  }
  if (value.startsWith("file:")) {
    const fileId = value.slice("file:".length);
    if (hierarchy(map).nodes.get(fileId)?.kind === "file") {
      const groupId = findGroupForNode(map, fileId);
      if (groupId) return { kind: "explicit", scope: { level: "file", groupId, fileId } };
    }
  }
  return { kind: "invalid" };
}

export function formatWorkspaceScope(scope: MapScope): string {
  switch (scope.level) {
    case "overview": return "overview";
    case "group": return "group:" + scope.groupId;
    case "file": return "file:" + scope.fileId;
  }
}
