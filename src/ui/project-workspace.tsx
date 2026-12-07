"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import tokens from "../../design-system/tokens.json" with { type: "json" };
import {
  explorerAncestors,
  findExplorerGroup,
  findFileForNode,
  findGroupForNode,
  findStaticPath,
  listExplorerGroups,
  projectMapScope,
  searchMapNodes,
  summarizeGraph,
} from "../domain/graph.js";
import type { ArchitectureGraph, ExplorerGroup, GraphPath, MapNodeItem, MapScope } from "../domain/graph.js";
import type { GraphEdge, GraphNode, SourceEvidence } from "../domain/map-schema.js";
import { formatProjectMarkdown } from "../domain/export-markdown.js";
import { limits } from "../domain/import-limits.js";
import { markdownFilename } from "../domain/project.js";
import type { Project, ProjectSummary } from "../domain/project.js";
import { deleteProject, getProject, listProjects } from "../browser/projects.js";
import { ArchitectureMap } from "./architecture-map.js";
import type { MapEdgeSelection } from "./architecture-map.js";
import { ArchiveUpload } from "./archive-upload.js";
import { BrandHeader, IznanMark } from "./brand-header.js";
import { EvidencePanel } from "./evidence-panel.js";
import type { EvidenceSelection, EvidenceSummary } from "./evidence-panel.js";
import { errorMessage } from "./error-message.js";
import { rememberProject } from "./recent-project.js";
import { ThemeButton } from "./theme-button.js";
import { SavedProjectList } from "./saved-project-list.js";
import { UiIcon } from "./ui-icon.js";
import { ChoiceField } from "./choice-field.js";
import { WorkspaceTool, workspaceTools } from "./workspace-tools.js";
import { formatWorkspaceScope, parseWorkspaceScope } from "./workspace-navigation.js";
import type { WorkspaceScopeRequest } from "./workspace-navigation.js";

type LeftDrawerTab = "explorer" | "coverage" | "trace";
type MobilePane = "map" | "explorer" | "code";

const searchKindLabels: Record<GraphNode["kind"], string> = {
  directory: "каталог",
  file: "файл",
  function: "функция",
  class: "класс",
  field: "поле",
  service: "сервис",
  storage: "хранилище",
};

type WorkspaceLoad =
  | { kind: "loading" | "missing" }
  | { kind: "error"; message: string }
  | { kind: "ready"; project: Project; projects: ProjectSummary[] };

export function SavedWorkspace({ projectId, scope, missing }: {
  projectId: string;
  scope: readonly string[];
  missing: ReactNode;
}) {
  const [state, setState] = useState<WorkspaceLoad>({ kind: "loading" });

  useEffect(() => {
    let revision = 0;
    async function load() {
      const current = ++revision;
      try {
        const [project, projects] = await Promise.all([getProject(projectId), listProjects()]);
        if (current !== revision) return;
        if (!project) {
          setState({ kind: "missing" });
          return;
        }
        rememberProject(project.id);
        setState((previous) => ({
          kind: "ready",
          project: previous.kind === "ready" && previous.project.snapshotId === project.snapshotId
            ? previous.project
            : project,
          projects,
        }));
      } catch (cause) {
        if (current === revision) setState({ kind: "error", message: errorMessage(cause) });
      }
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void load();
    }
    void load();
    window.addEventListener("pageshow", restore);
    return () => {
      revision++;
      window.removeEventListener("pageshow", restore);
    };
  }, [projectId]);

  if (state.kind === "missing") return missing;
  if (state.kind === "ready") {
    return <ProjectWorkspace
      project={state.project}
      projects={state.projects}
      scopeRequest={parseWorkspaceScope(state.project.map, scope)}
    />;
  }
  return (
    <>
      <BrandHeader mode="workspace" />
      <main id="main-content" className="workspace missing-page" tabIndex={-1}>
        {state.kind === "error" ? (
          <p className="error" role="alert">{state.message}</p>
        ) : (
          <p className="muted" role="status">Открываем карту…</p>
        )}
      </main>
    </>
  );
}

export function ProjectWorkspace({ project, projects, scopeRequest }: {
  project: Project;
  projects: readonly ProjectSummary[];
  scopeRequest: WorkspaceScopeRequest;
}) {
  const explorerGroups = useMemo(() => listExplorerGroups(project.map), [project.map]);
  const initialView = useMemo(() => initialWorkspaceState(explorerGroups), [explorerGroups]);
  function downloadMarkdown() {
    const url = URL.createObjectURL(new Blob([formatProjectMarkdown(project)], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = markdownFilename(project.name);
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      // Give the browser time to consume the URL before releasing it.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  const [selection, setSelection] = useState<EvidenceSelection | null>(null);
  const [edgeSelection, setEdgeSelection] = useState<MapEdgeSelection | null>(null);
  const [mapScope, setMapScope] = useState<MapScope>(
    () => scopeRequest.kind === "explicit" ? scopeRequest.scope : initialView.scope,
  );
  const appliedScope = useRef(mapScope);
  const [scopeUnavailable, setScopeUnavailable] = useState(scopeRequest.kind === "invalid");
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<LeftDrawerTab>("explorer");
  const [leftOpen, setLeftOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const pendingDeleteFocusRef = useRef<"cancel" | "trigger" | null>(null);

  useEffect(() => {
    const target = pendingDeleteFocusRef.current;
    if (!target) return;
    pendingDeleteFocusRef.current = null;
    if (target === "cancel") deleteCancelRef.current?.focus();
    else deleteTriggerRef.current?.focus();
  }, [confirmDelete]);
  const [mobilePane, setMobilePane] = useState<MobilePane>("map");
  const [showAllLevelNodes, setShowAllLevelNodes] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [topInset, setTopInset] = useState(0);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLElement>(null);
  const mapToolsRef = useRef<HTMLElement>(null);
  const projectsTrigger = useRef<HTMLButtonElement>(null);

  // Path tracer state
  const [traceFrom, setTraceFrom] = useState("");
  const [traceTo, setTraceTo] = useState("");
  const [traceFromQuery, setTraceFromQuery] = useState("");
  const [traceToQuery, setTraceToQuery] = useState("");
  const [trace, setTrace] = useState<GraphPath | null | undefined>();

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);

  const mobileTabs = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const cmdPaletteRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | SVGElement | null>(null);
  const leftDrawerOrigin = useRef<HTMLButtonElement>(null);
  const inspectorTrigger = useRef<HTMLButtonElement>(null);
  const inspectorOrigin = useRef<HTMLElement | SVGElement | null>(null);

  const nodeById = useMemo(() => new Map(project.map.nodes.map((node) => [node.id, node])), [project.map.nodes]);
  const evidenceById = useMemo(() => new Map(project.map.evidence.map((item) => [item.id, item])), [project.map.evidence]);
  const selectionKey = useMemo(() => JSON.stringify(selection), [selection]);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    if (scopeRequest.kind !== "explicit" || mapScope.level === "overview") return initialView.expanded;
    const expanded = { ...initialView.expanded };
    for (const { id } of explorerAncestors(project.map, mapScope.groupId)) expanded[id] = true;
    return expanded;
  });

  const projectedItems = useMemo(
    () => projectMapScope(project.map, mapScope, { trace, limit: 48, onlyConnected: !showAllLevelNodes, keepNodeId: activeNodeId }),
    [project.map, mapScope, trace, showAllLevelNodes, activeNodeId],
  );

  const activeTraceStep = edgeSelection && ("relationId" in edgeSelection
    ? edgeSelection.relationId
    : projectedItems.links.find(({ id, relations }) => id === edgeSelection.linkId && relations.length === 1)?.relations[0]?.id);

  const searchHits = useMemo(() => searchMapNodes(project.map, searchQuery, 14), [project.map, searchQuery]);

  const analyzed = project.map.coverage.filter(({ status }) => status === "analyzed").length;
  const partialCount = project.map.coverage.filter(({ status }) => status === "partial").length;
  const profiledFiles = useMemo(() => project.map.coverage.filter((file) => file.profiles?.length), [project.map.coverage]);
  const httpRequests = useMemo(() => project.map.edges.filter(({ kind }) => kind === "requests"), [project.map.edges]);
  const externalGroups = useMemo(() => {
    const groups = new Map<string, Set<string>>();
    for (const { reference, evidenceIds } of project.map.externals ?? []) {
      const ids = groups.get(reference) ?? new Set<string>();
      for (const id of evidenceIds) ids.add(id);
      groups.set(reference, ids);
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b, "ru"));
  }, [project.map.externals]);
  const omittedFiles = useMemo(
    () =>
      project.map.coverage.filter(
        (file) => file.reason && (file.status !== "analyzed" || !file.profiles?.length),
      ),
    [project.map.coverage],
  );
  const omittedGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const item of omittedFiles) {
      const key = item.reason?.trim() || "Пропущено при разборе";
      const list = groups.get(key) ?? [];
      list.push(item.path);
      groups.set(key, list);
    }
    return [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [omittedFiles]);
  const gapGroups = useMemo(() => {
    const groups = new Map<string, typeof project.map.gaps>();
    for (const gap of project.map.gaps) {
      const key = gap.reason?.trim() || "Неразрешённая связь";
      const list = groups.get(key) ?? [];
      list.push(gap);
      groups.set(key, list);
    }
    return [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [project.map.gaps]);

  const graphSummary = useMemo(() => summarizeGraph(project.map, project.map.coverage), [project.map]);

  const activeFileId = useMemo(() => {
    if (mapScope.level === "file") return mapScope.fileId;
    if (activeNodeId) return findFileForNode(project.map, activeNodeId);
    return null;
  }, [mapScope, activeNodeId, project.map]);

  const groupId = mapScope.level === "overview" ? null : mapScope.groupId;
  const ancestors = useMemo(() => (groupId === null ? [] : explorerAncestors(project.map, groupId)), [project.map, groupId]);
  const scopeFile = useMemo(
    () => (mapScope.level === "file" ? nodeById.get(mapScope.fileId) ?? null : null),
    [mapScope, nodeById],
  );

  function openSearchPalette() {
    const active = document.activeElement;
    previousFocusRef.current = active instanceof HTMLElement || active instanceof SVGElement ? active : null;
    setSearchIndex(0);
    setSearchOpen(true);
  }

  function closeSearchPalette(restoreFocus = true) {
    setSearchOpen(false);
    if (restoreFocus) {
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      requestAnimationFrame(() => {
        if (target !== document.body && target?.isConnected && target.getClientRects().length) target.focus();
        else document.querySelector<HTMLButtonElement>(".float-search-trigger")?.focus();
      });
    } else {
      previousFocusRef.current = null;
    }
  }

  function closeLeftDrawer() {
    const trigger = leftDrawerOrigin.current;
    setLeftOpen(false);
    leftDrawerOrigin.current = null;
    if (trigger?.getClientRects().length) trigger.focus();
  }

  function closeInspector() {
    setInspectorOpen(false);
    const origin = inspectorOrigin.current;
    inspectorOrigin.current = null;
    if (origin?.isConnected && origin.getClientRects().length) origin.focus();
    else inspectorTrigger.current?.focus();
  }

  function closeWorkspaceProjects() {
    setProjectsOpen(false);
    projectsTrigger.current?.focus({ preventScroll: true });
  }

  async function removeProject() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await deleteProject(project.id);
      window.location.replace("/");
    } catch (cause) {
      setDeleteError(errorMessage(cause));
      setDeleteBusy(false);
    }
  }

  function focusWorkspace(pane: "map" | "code", hiddenOrigin?: Element) {
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (hiddenOrigin && (hiddenOrigin.getClientRects().length || (active !== hiddenOrigin && active !== document.body))) return;
      const tab = mobileTabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (tab?.getClientRects().length) {
        tab.focus();
      } else {
        const target = pane === "code" ? "#ws-inspector h2" : "#main-content";
        document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
      }
    });
  }

  // Global keyboard shortcuts: Cmd/Ctrl+K for search, Escape to close overlays
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const searchShortcutPressed = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (searchShortcutPressed) {
        event.preventDefault();
        setProjectsOpen(false);
        if (searchOpen) closeSearchPalette(true);
        else openSearchPalette();
        return;
      }
      if (!event.defaultPrevented && event.key === "Escape") {
        if (projectsOpen) {
          event.preventDefault();
          closeWorkspaceProjects();
          return;
        }
        if (searchOpen) {
          event.preventDefault();
          closeSearchPalette(true);
          return;
        }
        const path = Array.from(workspaceRef.current?.querySelectorAll<HTMLDetailsElement>(".scope-path[open]") ?? [])
          .find((details) => details.getClientRects().length > 0);
        if (path) {
          event.preventDefault();
          path.open = false;
          path.querySelector("summary")?.focus();
          return;
        }
        if (!(event.target instanceof Element) || event.target.closest("input, select, textarea, [contenteditable=true]")) return;
        if (mobileTabs.current?.getClientRects().length) return;
        if (leftOpen && event.target.closest("#ws-sidebar")) closeLeftDrawer();
        else if (inspectorOpen) closeInspector();
        else if (leftOpen) closeLeftDrawer();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [searchOpen, leftOpen, inspectorOpen, projectsOpen]);

  useEffect(() => {
    if (!projectsOpen) return;
    const picker = projectsTrigger.current?.closest(".workspace-project-picker");
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !picker?.contains(event.target)) setProjectsOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    const reset = () => setProjectsOpen(false);
    window.addEventListener("pageshow", reset);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("pageshow", reset);
    };
  }, [projectsOpen]);

  const restoreScopeFromLocation = useEffectEvent((focus: boolean) => {
    const url = new URL(window.location.href);
    if (url.pathname !== "/projects/" + project.id) return;
    const request = parseWorkspaceScope(project.map, url.searchParams.getAll("scope"));
    const nextScope = request.kind === "explicit" ? request.scope : initialView.scope;
    setScopeUnavailable(request.kind === "invalid");
    if (request.kind === "invalid") {
      url.searchParams.delete("scope");
      window.history.replaceState(null, "", url);
    }
    if (formatWorkspaceScope(appliedScope.current) === formatWorkspaceScope(nextScope)) return;

    applyMapScope(nextScope, true);
    if (focus) focusWorkspace("map");
  });

  useEffect(() => {
    // Let the parent App Router install its History API wrappers first.
    const frame = requestAnimationFrame(() => restoreScopeFromLocation(false));
    const onPopState = () => restoreScopeFromLocation(true);
    window.addEventListener("popstate", onPopState);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("popstate", onPopState);
    };
  }, [project.id]);

  useEffect(() => {
    const mobileLayout = window.matchMedia(`(max-width: ${tokens.breakpoints.md})`);
    const restoreHiddenFocus = () => {
      for (const path of workspaceRef.current?.querySelectorAll<HTMLDetailsElement>(".scope-path[open]") ?? []) {
        if (!path.getClientRects().length) path.open = false;
      }
      const active = document.activeElement;
      if (active?.closest(".canvas-workspace") && !active.getClientRects().length) {
        focusWorkspace("map", active);
      }
    };
    mobileLayout.addEventListener("change", restoreHiddenFocus);
    return () => mobileLayout.removeEventListener("change", restoreHiddenFocus);
  }, []);

  useEffect(() => {
    const workspace = workspaceRef.current;
    const header = topbarRef.current;
    const tools = mapToolsRef.current;
    const sidebar = workspace?.querySelector<HTMLElement>("#ws-sidebar");
    const inspector = workspace?.querySelector<HTMLElement>("#ws-inspector");
    if (!workspace || !header || !tools || !sidebar || !inspector) return;

    const mobile = window.matchMedia(`(max-width: ${tokens.breakpoints.md})`);
    const clearInsets = () => {
      for (const overlay of [tools, sidebar, inspector]) overlay.style.removeProperty("top");
    };
    const measure = () => {
      if (mobile.matches) {
        clearInsets();
        setTopInset(0);
        return;
      }
      const gap = Number.parseFloat(getComputedStyle(workspace).getPropertyValue("--space-2"));
      const afterHeader = Math.ceil(header.getBoundingClientRect().bottom) + gap;
      tools.style.top = `${afterHeader}px`;
      inspector.style.top = `${afterHeader}px`;
      const afterTools = Math.ceil(tools.getBoundingClientRect().bottom) + gap;
      sidebar.style.top = `${afterTools}px`;
      setTopInset(afterTools);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(tools);
    mobile.addEventListener("change", measure);
    measure();
    return () => {
      observer.disconnect();
      mobile.removeEventListener("change", measure);
      clearInsets();
    };
  }, []);

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [searchOpen]);

  useEffect(() => {
    setSearchIndex(0);
  }, [searchQuery]);

  useEffect(() => {
    if (!searchOpen) return;
    const active = cmdPaletteRef.current?.querySelector<HTMLElement>(".cmd-item.is-highlighted");
    active?.scrollIntoView({ block: "nearest" });
  }, [searchOpen, searchIndex]);

  function openEvidence(
    next: EvidenceSelection,
    edge: MapEdgeSelection | null = null,
    focused = document.activeElement,
  ) {
    if (focused !== document.body && (focused instanceof HTMLElement || focused instanceof SVGElement) &&
      !focused.closest("#ws-inspector")) {
      inspectorOrigin.current = focused;
    }
    setSelection(next);
    setEdgeSelection(edge);
    setInspectorOpen(true);
  }

  function applyMapScope(nextScope: MapScope, restore = false) {
    setShowAllLevelNodes(false);
    appliedScope.current = nextScope;
    setMapScope(nextScope);
    setEdgeSelection(null);
    if (restore || nextScope.level !== "file") {
      setActiveNodeId(null);
      setSelection(null);
    }
    if (restore) {
      setTrace(undefined);
      closeSearchPalette(false);
      setProjectsOpen(false);
      setMobilePane("map");
    }
    if (nextScope.level !== "overview") {
      const nextAncestors = explorerAncestors(project.map, nextScope.groupId);
      setExpandedGroups((previous) => {
        if (nextAncestors.every(({ id }) => previous[id])) return previous;
        const expanded = { ...previous };
        for (const { id } of nextAncestors) expanded[id] = true;
        return expanded;
      });
    }
  }

  function handleScopeChange(nextScope: MapScope) {
    const url = new URL(window.location.href);
    const request = parseWorkspaceScope(project.map, url.searchParams.getAll("scope"));
    const currentScope = request.kind === "explicit" ? request.scope : initialView.scope;
    const value = formatWorkspaceScope(nextScope);
    if (formatWorkspaceScope(currentScope) !== value) {
      url.searchParams.set("scope", value);
      window.history.pushState(null, "", url);
    }
    setScopeUnavailable(false);
    applyMapScope(nextScope);
  }

  function navigateMapScope(nextScope: MapScope) {
    handleScopeChange(nextScope);
    setMobilePane("map");
    focusWorkspace("map");
  }

  function toggleExplorerGroup(targetGroupId: string) {
    setExpandedGroups((previous) => ({ ...previous, [targetGroupId]: !previous[targetGroupId] }));
  }

  function selectNode(node: GraphNode, origin?: HTMLElement | SVGElement | null) {
    const file = node.kind === "file";
    const coverage = file ? project.map.coverage.find(({ path }) => path === node.path) : undefined;
    const directory = node.path.includes("/") ? node.path.slice(0, node.path.lastIndexOf("/")) : undefined;
    setActiveNodeId(node.id);
    openEvidence({
      label: node.name,
      subtitle: file ? directory : node.path,
      ids: node.evidenceIds,
      reason: coverage?.reason,
      profiles: node.condition?.profiles ?? coverage?.profiles,
    }, null, origin);
  }

  function jumpToNode(nodeId: string, closeSearch = true, fromKeyboard = false) {
    const node = nodeById.get(nodeId);
    if (!node) return;
    const targetGroupId = findGroupForNode(project.map, node.id);
    const searchOrigin = closeSearch ? previousFocusRef.current : undefined;
    if (closeSearch) {
      closeSearchPalette(false);
      setSearchQuery("");
    }
    if (node.kind === "directory") {
      handleScopeChange(node.path ? { level: "group", groupId: targetGroupId } : { level: "overview" });
      setMobilePane("map");
      if (closeSearch || fromKeyboard) focusWorkspace("map");
      return;
    }
    const fileId = findFileForNode(project.map, node.id);
    if (fileId) {
      handleScopeChange({ level: "file", groupId: findGroupForNode(project.map, fileId), fileId });
    } else if (targetGroupId) {
      handleScopeChange({ level: "group", groupId: targetGroupId });
    }
    selectNode(node, searchOrigin);
    setMobilePane("map");
    if (closeSearch || fromKeyboard) focusWorkspace("code");
  }

  function openItemFromSide(item: { id: string; groupId?: string }) {
    const node = nodeById.get(item.id);
    if (!node) return;
    const targetGroupId = item.groupId || findGroupForNode(project.map, item.id);
    const fileId = findFileForNode(project.map, item.id);
    if (fileId) {
      handleScopeChange({ level: "file", groupId: findGroupForNode(project.map, fileId), fileId });
    } else if (targetGroupId) {
      handleScopeChange({ level: "group", groupId: targetGroupId });
    }
    selectNode(node);
  }

  function toggleLeftDrawer(tab: LeftDrawerTab, opener: HTMLButtonElement) {
    if (leftOpen && leftTab === tab) {
      setLeftOpen(false);
      leftDrawerOrigin.current = null;
    } else {
      leftDrawerOrigin.current = opener;
      setLeftTab(tab);
      setLeftOpen(true);
    }
  }

  function showMobilePane(pane: MobilePane) {
    setMobilePane(pane);
    requestAnimationFrame(() => {
      const active = mobileTabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (active?.getClientRects().length) active.focus();
    });
  }

  function describeEdge(edge: GraphEdge) {
    function endpoint(id: string) {
      const node = nodeById.get(id);
      if (!node) return id;
      if (node.kind === "directory") return (node.path || ".") + "/";
      return node.kind === "file" ? node.path : node.path + " · " + node.name;
    }
    return endpoint(edge.source) + " → " + endpoint(edge.target) + " · " + edge.label;
  }

  function openTraceEdge(edge: GraphEdge) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    openEvidence({
      label: describeEdge(edge),
      route: {
        fromName: sourceNode?.name ?? edge.source,
        fromPath: sourceNode?.path ?? edge.source,
        toName: targetNode?.name ?? edge.target,
        toPath: targetNode?.path ?? edge.target,
        action: edge.label,
      },
      ids: edge.evidenceIds,
      profiles: edge.condition?.profiles,
    }, { relationId: edge.id });
    showMobilePane("code");
  }

  const hasSearchQuery = Boolean(searchQuery.trim());
  const paletteItems = hasSearchQuery
    ? searchHits.map(({ node }) => ({ id: node.id, name: node.name, path: node.path, badge: searchKindLabels[node.kind] }))
    : graphSummary.entryFiles.map((entry) => ({
        id: entry.id,
        name: entry.name,
        path: entry.path,
        badge: `${entry.linksCount} св.`,
      }));

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!paletteItems.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSearchIndex((i) => (i + 1) % paletteItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSearchIndex((i) => (i - 1 + paletteItems.length) % paletteItems.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = paletteItems[searchIndex] ?? paletteItems[0];
      if (target) jumpToNode(target.id);
    }
  }

  function onPaletteKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const container = cmdPaletteRef.current;
    if (!container) return;
    const focusables = Array.from(
      container.querySelectorAll<HTMLElement>('input, button:not(:disabled), [tabindex]:not([tabindex="-1"])'),
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function renderGroup(group: ExplorerGroup, depth: number) {
    const expanded = Boolean(expandedGroups[group.id]);
    const current = mapScope.level !== "overview" && mapScope.groupId === group.id;
    const childCount = group.children.length + group.items.length;
    const active = group.items.some(({ id }) => id === activeNodeId) ? activeNodeId : activeFileId;
    return (
      <li key={group.id} className="explorer-group">
        <div className="explorer-group-row">
          <button
            type="button"
            className="explorer-group-toggle"
            aria-expanded={expanded}
            aria-label={(expanded ? "Свернуть папку " : "Раскрыть папку ") + group.name}
            onClick={() => toggleExplorerGroup(group.id)}
          >
            <UiIcon name="chevronDown" />
          </button>
          <button
            type="button"
            aria-current={current ? "location" : undefined}
            aria-label={"Открыть папку " + group.name + " на карте"}
            title={group.path || group.name}
            className={"explorer-group-btn" + (current ? " is-current-group" : "")}
            onClick={() => navigateMapScope({ level: "group", groupId: group.id })}
          >
            <span className="explorer-group-name">{group.name}</span>
            <span className="muted mono">{childCount}</span>
          </button>
        </div>
        {expanded &&
          (childCount ? (
            <ul className={`explorer-files${depth >= 5 ? " is-deep" : ""}`}>
              {group.children.map((child) => renderGroup(child, depth + 1))}
              {group.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === active ? "true" : undefined}
                    className={`explorer-file-btn${item.id === active ? " is-active" : ""}`}
                    title={item.path}
                    onClick={() => {
                      openItemFromSide({ id: item.id, groupId: group.id });
                      const mobile = Boolean(mobileTabs.current?.getClientRects().length);
                      showMobilePane(mobile && item.kind === "file" ? "code" : "map");
                    }}
                  >
                    <span className="explorer-file-name mono">{item.name}</span>
                    {item.meta && (
                      <span
                        className="explorer-count mono"
                        title={item.kind === "file" ? `Символов в файле: ${item.meta}` : item.meta}
                      >
                        {item.meta}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted explorer-empty">Пустой каталог</p>
          ))}
      </li>
    );
  }

  function moveTabOnKey<T extends string>(
    event: KeyboardEvent<HTMLButtonElement>,
    order: readonly T[],
    current: T,
    apply: (next: T) => void,
  ) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (order.indexOf(current) + 1) % order.length;
    else if (event.key === "ArrowLeft") nextIndex = (order.indexOf(current) - 1 + order.length) % order.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = order.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    apply(order[nextIndex]);
    const siblings = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    siblings?.[nextIndex]?.focus();
  }

  const evidenceSummary: EvidenceSummary = {
    languages: graphSummary.languages,
    filesCount: project.map.coverage.length,
    analyzedCount: analyzed,
    symbolsCount: graphSummary.symbolsCount,
    edgesCount: project.map.edges.length,
    gapsCount: project.map.gaps.length,
    entryFiles: graphSummary.entryFiles,
    onOpenEntry: openItemFromSide,
    createdAt: project.createdAt,
    archiveSha256: project.sha256,
  };

  const traceFromOptions = useMemo(
    () => buildTraceOptions(project.map, projectedItems.items, [traceFrom, traceTo], groupId, traceFromQuery, evidenceById),
    [project.map, projectedItems.items, traceFrom, traceTo, groupId, traceFromQuery, evidenceById],
  );
  const traceToOptions = useMemo(
    () => buildTraceOptions(project.map, projectedItems.items, [traceFrom, traceTo], groupId, traceToQuery, evidenceById),
    [project.map, projectedItems.items, traceFrom, traceTo, groupId, traceToQuery, evidenceById],
  );

  const parentGroup = mapScope.level === "file" ? ancestors.at(-1) : ancestors.at(-2);
  const parentScope: MapScope | null = mapScope.level === "overview"
    ? null
    : mapScope.level === "file"
      ? { level: "group", groupId: mapScope.groupId }
      : parentGroup ? { level: "group", groupId: parentGroup.id } : { level: "overview" };
  const parentLabel = parentScope?.level === "overview"
    ? "К обзору"
    : parentGroup?.path ? "К папке " + parentGroup.name : "К корню проекта";

  const scopeLabel =
    mapScope.level === "file"
      ? scopeFile?.name ?? ""
      : mapScope.level === "group"
        ? ancestors.at(-1)?.name ?? ""
        : "Обзор";
  const mobileSelectionLabel = selection && ("relations" in selection
    ? selection.relations[0]?.route?.action ?? selection.label
    : selection.route?.action ?? selection.label);
  const ancestorLinks = mapScope.level === "group" ? ancestors.slice(0, -1) : ancestors;
  const condensedPath = ancestorLinks.length > 2;

  function renderFullPath(show: boolean, current?: string) {
    if (!show) return null;
    const openFromPath = (event: MouseEvent<HTMLButtonElement>, scope: MapScope) => {
      const disclosure = event.currentTarget.closest("details");
      if (disclosure) disclosure.open = false;
      navigateMapScope(scope);
    };
    return (
      <details className="scope-path">
        <summary className="nokey" aria-label={current ? `Полный путь: ${current}` : undefined} title="Полный путь">
          <span>{current ?? "Полный путь"}</span><UiIcon name="chevronDown" />
        </summary>
        <ol className="scope-path-list">
          <li>
            <button type="button" className="crumb-btn" onClick={(event) => openFromPath(event, { level: "overview" })}>
              Обзор
            </button>
          </li>
          {ancestors.map((group) => (
            <li key={group.id}>
              {mapScope.level === "group" && group.id === mapScope.groupId ? (
                <span>{group.name}</span>
              ) : (
                <button
                  type="button"
                  className="crumb-btn"
                  onClick={(event) => openFromPath(event, { level: "group", groupId: group.id })}
                >
                  {group.name}
                </button>
              )}
            </li>
          ))}
          {scopeFile && <li><span>{scopeFile.name}</span></li>}
        </ol>
      </details>
    );
  }

  return (
    <div
      ref={workspaceRef}
      className="canvas-workspace"
      data-inspector-open={inspectorOpen ? "true" : undefined}
      data-mobile-pane={mobilePane}
    >
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          setMobilePane("map");
          requestAnimationFrame(() => document.getElementById("main-content")?.focus({ preventScroll: true }));
        }}
      >
        К содержимому
      </a>

      <header ref={topbarRef} className="canvas-topbar">
        <div className="float-identity">
          <a href="/" className="float-brand-link" aria-label="IZNAN — на главную" title="IZNAN — на главную">
            <IznanMark />
          </a>
          <div className="workspace-project-picker">
            <h1 className="float-project-title" aria-label={project.name}>
              <button
                ref={projectsTrigger}
                className="float-project-switch"
                type="button"
                aria-label={"Сменить проект, текущий проект " + project.name}
                title={project.name}
                aria-expanded={projectsOpen}
                aria-controls="workspace-projects"
                onClick={() => {
                  if (!projectsOpen) {
                    workspaceRef.current?.querySelectorAll<HTMLDetailsElement>(".scope-path[open]").forEach((path) => { path.open = false; });
                  }
                  setProjectsOpen(!projectsOpen);
                }}
              >
                <span>{project.name}</span>
                <UiIcon name="chevronDown" />
              </button>
            </h1>
            <nav id="workspace-projects" className="workspace-projects" aria-label="Проекты" hidden={!projectsOpen}>
              {projectsOpen && (
                <>
                  <SavedProjectList projects={projects} currentProjectId={project.id} />
                  <ArchiveUpload maxZipBytes={limits.zipBytes} mode="project-menu" onCancel={closeWorkspaceProjects} />
                </>
              )}
            </nav>
          </div>
        </div>

        <nav className="float-breadcrumbs" aria-label="Уровни карты">
          {condensedPath ? renderFullPath(true, scopeLabel) : (
            <>
              {parentScope && (
                <>
                  <button type="button" className="crumb-btn" onClick={() => navigateMapScope({ level: "overview" })}>
                    Обзор
                  </button>
                  <span className="crumb-sep" aria-hidden="true">/</span>
                  {ancestorLinks.map((group) => (
                    <span key={group.id} className="crumb-segment">
                      <button type="button" className="crumb-btn" title={group.name} onClick={() => navigateMapScope({ level: "group", groupId: group.id })}>
                        {group.path ? group.name : "Корень"}
                      </button>
                      <span className="crumb-sep" aria-hidden="true">/</span>
                    </span>
                  ))}
                </>
              )}
              <span className={scopeFile ? "crumb-current mono" : "crumb-current"} aria-current="location">{scopeLabel}</span>
            </>
          )}
        </nav>

        <div className="float-actions">
          <button
            type="button"
            className="float-search-trigger"
            aria-label="Найти файл или символ"
            aria-keyshortcuts="Control+K Meta+K"
            onClick={openSearchPalette}
          >
            <UiIcon name="search" />
            <span>Найти</span>
            <kbd className="search-kbd mono" aria-hidden="true">Ctrl+K</kbd>
          </button>
          <button
            type="button"
            className="float-action-btn"
            data-download=""
            aria-label="Скачать .md"
            title="Скачать карту в Markdown (.md)"
            onClick={downloadMarkdown}
          >
            <UiIcon name="download" />
            <span>Скачать .md</span>
          </button>
          <button
            ref={inspectorTrigger}
            type="button"
            className={`float-action-btn${inspectorOpen ? " is-active" : ""}`}
            aria-controls="ws-inspector"
            aria-expanded={inspectorOpen}
            title={selection ? "Показать код" : "Сводка снимка"}
            onClick={(event) => {
              inspectorOrigin.current = inspectorOpen ? null : event.currentTarget;
              setInspectorOpen(!inspectorOpen);
            }}
          >
            <UiIcon name="panelRight" />
            <span>{selection ? "Код" : "Сводка"}</span>
          </button>
          <ThemeButton />
        </div>
      </header>

      {/* Mobile tab bar */}
      <div className="canvas-mobile-bar">
        <div className="mobile-workspace-tabs" ref={mobileTabs} role="tablist" aria-label="Разделы рабочей области">
          <button
            type="button"
            role="tab"
            tabIndex={mobilePane === "map" ? 0 : -1}
            aria-controls="ws-map"
            aria-selected={mobilePane === "map"}
            className={`ws-tab-btn${mobilePane === "map" ? " is-active" : ""}`}
            onKeyDown={(e) => moveTabOnKey(e, ["map", "explorer", "code"] as const, mobilePane, setMobilePane)}
            onClick={() => setMobilePane("map")}
          >
            Карта
          </button>
          <button
            type="button"
            role="tab"
            tabIndex={mobilePane === "explorer" ? 0 : -1}
            aria-controls="ws-sidebar"
            aria-selected={mobilePane === "explorer"}
            className={`ws-tab-btn${mobilePane === "explorer" ? " is-active" : ""}`}
            onKeyDown={(e) => moveTabOnKey(e, ["map", "explorer", "code"] as const, mobilePane, setMobilePane)}
            onClick={() => setMobilePane("explorer")}
          >
            Проводник
          </button>
          <button
            type="button"
            role="tab"
            tabIndex={mobilePane === "code" ? 0 : -1}
            aria-controls="ws-inspector"
            aria-selected={mobilePane === "code"}
            className={`ws-tab-btn${mobilePane === "code" ? " is-active" : ""}`}
            onKeyDown={(e) => moveTabOnKey(e, ["map", "explorer", "code"] as const, mobilePane, setMobilePane)}
            onClick={() => setMobilePane("code")}
          >
            Код и сводка
          </button>
        </div>
        {parentScope && (mobilePane === "map" || mobilePane === "code") && (
          <div className="mobile-scope-bar">
            <span className="mobile-scope-path mono">{scopeLabel}</span>
            <button type="button" className="scope-parent-btn mobile-scope-up" title={parentLabel} onClick={() => navigateMapScope(parentScope)}>
              {parentLabel}
            </button>
            {renderFullPath(ancestorLinks.length > 1)}
          </div>
        )}
        {selection && mobilePane === "map" && (
          <div className="mobile-selection-bar">
            {!(parentScope && mapScope.level === "file" && mobileSelectionLabel === scopeLabel) && (
              <span className="mobile-selection-label mono">{mobileSelectionLabel}</span>
            )}
            <button type="button" onClick={() => showMobilePane("code")}>
              Открыть код
            </button>
          </div>
        )}
      </div>

      {/* Fullscreen map canvas */}
      <div className="scope-status" role="status">{scopeUnavailable
        ? "Этот уровень карты недоступен. Открыта начальная область проекта."
        : ""}</div>
      <main id="main-content" tabIndex={-1} className={`canvas-stage${mobilePane !== "map" ? " is-mobile-hidden" : ""}`}>
        <div id="ws-map" className="canvas-map-host">
          <nav ref={mapToolsRef} className="canvas-tools float-pill" aria-label="Инструменты карты">
            {workspaceTools.map((tool) => (
              <WorkspaceTool
                key={tool.id}
                tool={tool}
                active={leftOpen && leftTab === tool.id}
                onSelect={(button) => toggleLeftDrawer(tool.id, button)}
              />
            ))}
          </nav>
          <ArchitectureMap
            map={project.map}
            evidenceById={evidenceById}
            scope={mapScope}
            leftDrawerOpen={leftOpen}
            rightDrawerOpen={inspectorOpen}
            topInset={topInset}
            onScopeChange={(scope, fromKeyboard) => {
              handleScopeChange(scope);
              if (fromKeyboard) focusWorkspace("map");
            }}
            activeNodeId={activeNodeId}
            edgeSelection={edgeSelection}
            onSelectNode={(node, fromKeyboard) => {
              selectNode(node);
              if (fromKeyboard) focusWorkspace("code");
            }}
            onEvidence={(next, linkId, fromKeyboard) => {
              openEvidence(next, { linkId });
              if (fromKeyboard) focusWorkspace("code");
            }}
            trace={trace}
            showAllLevelNodes={showAllLevelNodes}
            onToggleShowAll={() => setShowAllLevelNodes((v) => !v)}
            onJumpToNode={(id, fromKeyboard) => jumpToNode(id, false, fromKeyboard)}
          />
        </div>
      </main>

      {/* Floating left drawer: Проводник / Охват / Путь */}
      <aside
        id="ws-sidebar"
        className={`float-drawer float-drawer-left stack${!leftOpen ? " is-desktop-hidden" : ""}${
          mobilePane !== "explorer" ? " is-mobile-hidden" : ""
        }`}
        aria-label="Проводник и инструменты"
      >
        <div className="drawer-top">
          <h2 className="drawer-tool-title t-title">{workspaceTools.find((tool) => tool.id === leftTab)?.label}</h2>
          <div className="ws-tabs ws-tabs-3" role="tablist" aria-label="Инструменты проекта">
            <button
              type="button"
              role="tab"
              id="tab-explorer"
              tabIndex={leftTab === "explorer" ? 0 : -1}
              aria-controls="panel-explorer"
              aria-selected={leftTab === "explorer"}
              className={`ws-tab-btn${leftTab === "explorer" ? " is-active" : ""}`}
              onKeyDown={(e) => moveTabOnKey(e, ["explorer", "coverage", "trace"] as const, leftTab, setLeftTab)}
              onClick={() => setLeftTab("explorer")}
            >
              Проводник
            </button>
            <button
              type="button"
              role="tab"
              id="tab-coverage"
              tabIndex={leftTab === "coverage" ? 0 : -1}
              aria-controls="panel-coverage"
              aria-selected={leftTab === "coverage"}
              className={`ws-tab-btn${leftTab === "coverage" ? " is-active" : ""}`}
              onKeyDown={(e) => moveTabOnKey(e, ["explorer", "coverage", "trace"] as const, leftTab, setLeftTab)}
              onClick={() => setLeftTab("coverage")}
            >
              Охват
            </button>
            <button
              type="button"
              role="tab"
              id="tab-trace"
              tabIndex={leftTab === "trace" ? 0 : -1}
              aria-controls="panel-trace"
              aria-selected={leftTab === "trace"}
              className={`ws-tab-btn${leftTab === "trace" ? " is-active" : ""}`}
              onKeyDown={(e) => moveTabOnKey(e, ["explorer", "coverage", "trace"] as const, leftTab, setLeftTab)}
              onClick={() => setLeftTab("trace")}
            >
              Путь
            </button>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            aria-label="Скрыть левую панель"
            title="Скрыть панель"
            onClick={closeLeftDrawer}
          >
            <UiIcon name="close" />
          </button>
        </div>

        <div id="panel-explorer" role="tabpanel" aria-labelledby="tab-explorer" hidden={leftTab !== "explorer"} className="drawer-body stack">
          <button
            type="button"
            className={`explorer-root-btn${mapScope.level === "overview" ? " is-active" : ""}`}
            aria-current={mapScope.level === "overview" ? "location" : undefined}
            onClick={() => {
              handleScopeChange({ level: "overview" });
              showMobilePane("map");
            }}
          >
            Обзор всех групп ({explorerGroups.length})
          </button>
          <ul className="explorer-groups">
            {explorerGroups.map((group) => renderGroup(group, 0))}
          </ul>
        </div>

        <div id="panel-coverage" role="tabpanel" aria-labelledby="tab-coverage" hidden={leftTab !== "coverage"} className="drawer-body stack">
          <div className="coverage-pills">
            <span className="metric-pill">Файлов <strong className="mono">{project.map.coverage.length}</strong></span>
            <span className="metric-pill is-ok">Разобрано <strong className="mono">{analyzed}</strong></span>
            {partialCount > 0 && (
              <span className="metric-pill is-warn">Частично <strong className="mono">{partialCount}</strong></span>
            )}
            <span className={`metric-pill${project.map.gaps.length > 0 ? " is-warn" : ""}`}>
              Неустановленные связи <strong className="mono">{project.map.gaps.length}</strong>
            </span>
          </div>
          <p className="muted coverage-note">
            {httpRequests.length > 0
              ? "Открой подтверждённый HTTP-запрос, чтобы увидеть строки вызова и обработчика."
              : "Открой зависимость или пробел, чтобы увидеть исходные строки."}
          </p>
          <div className="coverage-list stack">
            {externalGroups.length > 0 && (
              <details className="coverage-group">
                <summary className="coverage-group-summary nokey">
                  <span>Внешние зависимости</span>
                  <span className="explorer-count mono">{externalGroups.length}</span>
                  <UiIcon name="chevronDown" />
                </summary>
                <div className="coverage-group-items stack">
                  {externalGroups.map(([reference, ids]) => (
                    <button
                      key={reference}
                      type="button"
                      className="coverage-gap-btn"
                      onClick={() => {
                        openEvidence({ label: reference, ids: [...ids] });
                        showMobilePane("code");
                      }}
                    >
                      {reference}
                    </button>
                  ))}
                </div>
              </details>
            )}
            {profiledFiles.length > 0 && (
              <details className="coverage-group">
                <summary className="coverage-group-summary nokey">
                  <span>Файлы с профилями разбора</span>
                  <span className="explorer-count mono">{profiledFiles.length}</span>
                  <UiIcon name="chevronDown" />
                </summary>
                <ul className="coverage-group-items">
                  {profiledFiles.map((file) => (
                    <li key={file.path}>
                      <button
                        type="button"
                        className="coverage-gap-btn"
                        onClick={() => {
                          openItemFromSide({ id: "file:" + file.path });
                          showMobilePane("code");
                        }}
                      >
                        {file.path}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {httpRequests.length > 0 && (
              <details className="coverage-group">
                <summary className="coverage-group-summary nokey">
                  <span>Подтверждённые HTTP-запросы</span>
                  <span className="explorer-count mono">{httpRequests.length}</span>
                  <UiIcon name="chevronDown" />
                </summary>
                <div className="coverage-group-items stack">
                  {httpRequests.map((edge) => (
                    <button
                      key={edge.id}
                      type="button"
                      className="coverage-gap-btn"
                      onClick={() => openTraceEdge(edge)}
                    >
                      {edge.label}
                    </button>
                  ))}
                </div>
              </details>
            )}
            {omittedGroups.map(([reason, paths]) => (
              <details key={reason} className="coverage-group">
                <summary className="coverage-group-summary nokey">
                  <span>{reason}</span>
                  <span className="explorer-count mono">{paths.length}</span>
                  <UiIcon name="chevronDown" />
                </summary>
                <ul className="coverage-group-items">
                  {paths.map((path) => (
                    <li key={path}>
                      <code className="source-path">{path}</code>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
            {gapGroups.map(([reason, items]) => (
              <details key={reason} className="coverage-group" open={gapGroups.length <= 2 && items.length <= 12}>
                <summary className="coverage-group-summary nokey">
                  <span>{reason}</span>
                  <span className="explorer-count mono">{items.length}</span>
                  <UiIcon name="chevronDown" />
                </summary>
                <div className="coverage-group-items stack">
                  {items.map((gap, index) => (
                    <button
                      key={index}
                      type="button"
                      className="coverage-gap-btn"
                      onClick={() => {
                        openEvidence({
                          label: gap.reference,
                          ids: gap.evidenceIds,
                          reason: gap.reason,
                          profiles: gap.condition?.profiles,
                        });
                        showMobilePane("code");
                      }}
                    >
                      {gap.reference}
                    </button>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </div>

        <div id="panel-trace" role="tabpanel" aria-labelledby="tab-trace" hidden={leftTab !== "trace"} className="drawer-body stack">
          <p className="muted coverage-note">Выбери начало и конец. Поиск идёт по направлению зависимостей.</p>
          <form
            className="stack trace-form"
            onSubmit={(event) => {
              event.preventDefault();
              const found = findStaticPath(project.map, traceFrom, traceTo);
              setTrace(found);
              if (found?.nodeIds.length) {
                const startGroup = findGroupForNode(project.map, found.nodeIds[0]);
                const endGroup = findGroupForNode(project.map, found.nodeIds.at(-1)!);
                if (startGroup && startGroup === endGroup) {
                  handleScopeChange({ level: "group", groupId: startGroup });
                } else {
                  handleScopeChange(initialView.scope);
                }
              }
            }}
          >
            <TraceEndpoint
              label="Откуда" options={traceFromOptions}
              query={traceFromQuery} onQuery={setTraceFromQuery}
              value={traceFrom} onChange={(id) => { setTraceFrom(id); setTrace(undefined); }}
            />
            <TraceEndpoint
              label="Куда" options={traceToOptions}
              query={traceToQuery} onQuery={setTraceToQuery}
              value={traceTo} onChange={(id) => { setTraceTo(id); setTrace(undefined); }}
            />
            <div className="trace-actions">
              <button type="submit" className="primary" disabled={!traceFrom || !traceTo || traceFrom === traceTo}>
                Найти путь
              </button>
              {(traceFrom || traceTo || traceFromQuery || traceToQuery || trace !== undefined) && (
                <button
                  type="button"
                  onClick={() => {
                    setTraceFrom("");
                    setTraceTo("");
                    setTraceFromQuery("");
                    setTraceToQuery("");
                    setTrace(undefined);
                  }}
                >
                  Сбросить
                </button>
              )}
            </div>
          </form>
          {trace === null && <p className="muted">Путь по подтверждённым связям не найден.</p>}
          {trace && trace.edgeIds.length === 0 && <p className="muted">Начальный и конечный узел совпадают.</p>}
          {trace && trace.edgeIds.length > 0 && (
            <ol className="trace-steps" role="list" aria-label="Шаги найденного пути">
              {trace.edgeIds.map((id) => {
                const edge = project.map.edges.find((item) => item.id === id);
                if (!edge) return null;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      className="trace-step-btn"
                      aria-current={activeTraceStep === id ? "step" : undefined}
                      onClick={() => openTraceEdge(edge)}
                    >
                      {describeEdge(edge)}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </aside>

      {/* Floating right inspector drawer */}
      <div
        id="ws-inspector"
        className={`float-drawer float-drawer-right${!inspectorOpen ? " is-desktop-hidden" : ""}${
          mobilePane !== "code" ? " is-mobile-hidden" : ""
        }`}
      >
        <EvidencePanel
          key={selectionKey}
          projectId={project.id}
          snapshotId={project.snapshotId}
          evidenceById={evidenceById}
          selection={selection}
          summary={evidenceSummary}
          summaryAction={
            <div className="stack summary-project-actions">
              {confirmDelete ? (
                <div className="stack summary-delete-confirm">
                  <p className="t-caption muted">Удалить снимок и исходники? Исходный ZIP останется на компьютере.</p>
                  <div className="summary-delete-actions">
                    <button type="button" className="summary-delete-danger" disabled={deleteBusy} onClick={() => void removeProject()}>
                      {deleteBusy ? "Удаляем…" : "Подтвердить удаление"}
                    </button>
                    <button
                      ref={deleteCancelRef}
                      type="button"
                      className="btn-inline"
                      disabled={deleteBusy}
                      onClick={() => {
                        pendingDeleteFocusRef.current = "trigger";
                        setConfirmDelete(false);
                        setDeleteError("");
                      }}
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  ref={deleteTriggerRef}
                  type="button"
                  className="summary-delete-danger"
                  disabled={deleteBusy}
                  onClick={() => {
                    pendingDeleteFocusRef.current = "cancel";
                    setConfirmDelete(true);
                  }}
                >
                  Удалить проект…
                </button>
              )}
              {deleteError && <p className="error" role="alert">{deleteError}</p>}
            </div>
          }
          onSelectRelation={(relationId) => setEdgeSelection({ relationId })}
          onResetSelection={() => {
            setSelection(null);
            setEdgeSelection(null);
            setActiveNodeId(null);
            focusWorkspace("code");
          }}
          onClose={closeInspector}
        />
      </div>

      {/* Cmd+K Command Palette Search */}
      {searchOpen && (
        <div
          className="cmd-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Поиск по проекту"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeSearchPalette(true);
          }}
        >
          <div ref={cmdPaletteRef} className="cmd-palette" onKeyDown={onPaletteKeyDown}>
            <div className="cmd-input-row">
              <UiIcon name="search" />
              <input
                ref={searchInputRef}
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={paletteItems.length > 0}
                aria-controls={paletteItems.length > 0 ? "cmd-listbox" : undefined}
                aria-activedescendant={paletteItems[searchIndex] ? `cmd-opt-${searchIndex}` : undefined}
                value={searchQuery}
                placeholder="Найти файл, папку или символ…"
                aria-label="Поиск по проекту"
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={onSearchKeyDown}
              />
              <button
                type="button"
                className="drawer-close-btn"
                aria-label="Закрыть поиск"
                onClick={() => closeSearchPalette(true)}
              >
                <UiIcon name="close" />
              </button>
            </div>
            <div className="cmd-results">
              {hasSearchQuery && paletteItems.length === 0 ? (
                <p className="muted cmd-empty">Совпадений по запросу «{searchQuery}» не найдено.</p>
              ) : (
                <div className={hasSearchQuery ? undefined : "cmd-empty"}>
                  {!hasSearchQuery && (
                    <p className="muted">Введи название или часть пути.</p>
                  )}
                  {paletteItems.length > 0 && (
                    <>
                      {!hasSearchQuery && <p className="cmd-section-label">Ключевые файлы</p>}
                      <ul id="cmd-listbox" role="listbox" className="cmd-list">
                        {paletteItems.map((item, index) => (
                          <li
                            key={item.id}
                            role="option"
                            id={`cmd-opt-${index}`}
                            aria-selected={index === searchIndex}
                            className={`cmd-item${index === searchIndex ? " is-highlighted" : ""}`}
                            onMouseEnter={() => setSearchIndex(index)}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => jumpToNode(item.id)}
                          >
                            <span className="cmd-item-name mono">{item.name}</span>
                            <span className="cmd-item-meta mono muted">{item.path}</span>
                            <span className={`cmd-item-badge${hasSearchQuery ? "" : " mono"}`}>{item.badge}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TraceEndpoint({
  label, options, query, onQuery, value, onChange,
}: {
  label: string;
  options: { items: ReactNode; hasMatches: boolean };
  query: string;
  onQuery: (query: string) => void;
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <fieldset className="trace-endpoint stack">
      <legend>{label}</legend>
      <label>
        Имя или путь
        <input
          type="search"
          aria-label={`Имя или путь (${label.toLowerCase()})`}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
        />
      </label>
      <label>
        Узел
        <ChoiceField aria-label={label + " — узел"} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">Выбери узел</option>
          {options.items}
        </ChoiceField>
      </label>
      {!options.hasMatches && <p className="muted" role="status">Совпадений не найдено</p>}
    </fieldset>
  );
}

function buildTraceOptions(
  map: ArchitectureGraph,
  detail: MapNodeItem[],
  selection: string[],
  groupId: string | null,
  query: string,
  evidenceById: ReadonlyMap<string, SourceEvidence>,
) {
  const groups = new Map(listExplorerGroups(map).map((group) => [group.id, group]));
  for (const id of [...detail.filter(({ kind }) => kind === "group").map((item) => item.id), ...selection, groupId]) {
    const group = id && findExplorerGroup(map, id);
    if (group) groups.set(group.id, group);
  }
  const term = query.trim().toLowerCase();
  if (term) {
    const matchedGroups = [...groups.values()].filter(({ path, name }) =>
      path.toLowerCase().includes(term) || name.toLowerCase().includes(term),
    );
    const matches = searchMapNodes(map, term, map.nodes.length).map(({ node }) => node);
    const included = new Set([...matchedGroups, ...matches].map(({ id }) => id));
    const retainedGroups = [...groups.values()].filter(({ id }) => selection.includes(id) && !included.has(id));
    const retainedNodes = map.nodes.filter(({ id }) => selection.includes(id) && !included.has(id));

    return {
      hasMatches: matchedGroups.length + matches.length > 0,
      items: (
        <>
          {matchedGroups.map(({ id, path, name }) => <option key={id} value={id}>{path || name} · каталог</option>)}
          {matches.map((node) => <option key={node.id} value={node.id}>{traceNodeLabel(node, evidenceById)}</option>)}
          {retainedGroups.map(({ id, path, name }) => <option key={id} value={id}>{path || name} · каталог</option>)}
          {retainedNodes.map((node) => <option key={node.id} value={node.id}>{traceNodeLabel(node, evidenceById)}</option>)}
        </>
      ),
    };
  }
  const detailItems = detail.filter(({ kind }) => kind !== "group");
  const detailIds = new Set(detailItems.map(({ id }) => id));
  const detailNodes = new Map(map.nodes.filter(({ id }) => detailIds.has(id)).map((node) => [node.id, node]));
  const files = map.nodes.filter(({ id, kind }) => kind === "file" && !detailIds.has(id)).slice(0, 80);
  const retained = map.nodes.filter(
    ({ id }) => selection.includes(id) && !detailIds.has(id) && !files.some((file) => file.id === id),
  );
  return { hasMatches: true, items: (
    <>
      <optgroup label="Группы">
        {[...groups.values()].map(({ id, name, path }) => (
          <option key={id} value={id}>
            {path || name}
          </option>
        ))}
      </optgroup>
      {detailItems.length > 0 && (
        <optgroup label="Узлы уровня">
          {detailItems.map(({ id, name, path }) => {
            const node = detailNodes.get(id);
            return (
              <option key={id} value={id}>
                {node && node.kind !== "file" ? traceNodeLabel(node, evidenceById) : name + (path ? " · " + path : "")}
              </option>
            );
          })}
        </optgroup>
      )}
      {files.length > 0 && (
        <optgroup label="Файлы проекта">
          {files.map(({ id, path }) => (
            <option key={id} value={id}>
              {path}
            </option>
          ))}
        </optgroup>
      )}
      {retained.length > 0 && (
        <optgroup label="Выбранные узлы">
          {retained.map((node) => (
            <option key={node.id} value={node.id}>{traceNodeLabel(node, evidenceById)}</option>
          ))}
        </optgroup>
      )}
    </>
  ) };
}

function traceNodeLabel(node: GraphNode, evidenceById: ReadonlyMap<string, SourceEvidence>) {
  if (node.kind === "file") return node.path;
  const line = evidenceById.get(node.evidenceIds[0])?.startLine;
  const symbolPrefix = `symbol:${node.path}:${line}:`;
  // Saved symbol IDs preserve the declaration column even when evidence only stores lines.
  const column = line && node.id.startsWith(symbolPrefix) ? node.id.slice(symbolPrefix.length).split(":")[0] : "";
  const location = line ? `${node.path}:${line}${column ? ":" + column : ""}` : node.path;
  return `${node.name} · ${location} · ${searchKindLabels[node.kind]}`;
}

function initialWorkspaceState(groups: readonly ExplorerGroup[]): {
  scope: MapScope;
  expanded: Record<string, boolean>;
} {
  if (groups.length !== 1) {
    return {
      scope: { level: "overview" },
      expanded: groups[0] ? { [groups[0].id]: true } : {},
    };
  }
  const expanded: Record<string, boolean> = {};
  let current = groups[0];
  expanded[current.id] = true;
  while (current.items.length === 0 && current.children.length === 1) {
    current = current.children[0];
    expanded[current.id] = true;
  }
  return {
    scope: { level: "group", groupId: current.id },
    expanded,
  };
}
