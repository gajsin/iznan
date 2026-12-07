import { describe, expect, it } from "vitest";
import type { ArchitectureGraph, MapScope } from "../src/domain/graph.js";
import { formatWorkspaceScope, parseWorkspaceScope } from "../src/ui/workspace-navigation.js";

const map: ArchitectureGraph = {
  nodes: [
    { id: "file:папка:one/source.ts", kind: "file", name: "source.ts", path: "папка:one/source.ts", evidenceIds: [] },
    { id: "file:root.ts", kind: "file", name: "root.ts", path: "root.ts", evidenceIds: [] },
    { id: "function:main", kind: "function", name: "main", path: "root.ts", evidenceIds: [] },
  ],
  groups: [],
  edges: [],
  emptyDirectories: ["папка:one/empty"],
};

describe("уровень карты в URL", () => {
  it("отличает штатное открытие и непригодные значения", () => {
    expect(parseWorkspaceScope(map, [])).toEqual({ kind: "default" });
    for (const values of [
      [""], ["wrong:overview"], ["overview", "overview"], ["file:function:main"],
      ["file:file:другой-проект.ts"], ["file:"], ["group:"], ["group:group:другой-проект"],
    ]) {
      expect(parseWorkspaceScope(map, values)).toEqual({ kind: "invalid" });
    }
  });

  it("восстанавливает ID в снимке без потери Unicode и двоеточий", () => {
    const scopes: MapScope[] = [
      { level: "overview" },
      { level: "group", groupId: "group:папка:one/empty" },
      { level: "group", groupId: "group:" },
      { level: "file", groupId: "group:папка:one", fileId: "file:папка:one/source.ts" },
      { level: "file", groupId: "group:", fileId: "file:root.ts" },
    ];
    for (const scope of scopes) {
      const encoded = new URLSearchParams({ scope: formatWorkspaceScope(scope) }).toString();
      expect(parseWorkspaceScope(map, new URLSearchParams(encoded).getAll("scope")))
        .toEqual({ kind: "explicit", scope });
    }
  });
});
