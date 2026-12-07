"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, CSSProperties, KeyboardEvent } from "react";
import { BaseEdge, MarkerType, MiniMap, Position, ReactFlow } from "@xyflow/react";
import type { Edge, EdgeProps, FitViewOptions, Node, ReactFlowInstance } from "@xyflow/react";
import dagre from "@dagrejs/dagre";
import tokens from "../../design-system/tokens.json" with { type: "json" };
import designContract from "../../design-system/contract.json" with { type: "json" };
import {
  explorerAncestors,
  findExplorerGroup,
  findFileForNode,
  findGroupForNode,
  projectMapScope,
} from "../domain/graph.js";
import type {
  ArchitectureGraph,
  GraphLink,
  GraphPath,
  MapNodeItem,
  MapScope,
} from "../domain/graph.js";
import type { GraphEdge, GraphNode, SourceEvidence } from "../domain/map-schema.js";
import type { EvidenceSelection } from "./evidence-panel.js";
import { UiIcon } from "./ui-icon.js";

type Item = Pick<MapNodeItem, "id" | "name" | "evidenceIds"> &
  Partial<Pick<MapNodeItem, "kind" | "path" | "meta" | "external">>;
type RoutedEdge = Edge<{ path: string; labelX: number; labelY: number }, "routed">;
export type MapEdgeSelection = { linkId: string } | { relationId: string };
const edgeTypes = { routed: DiagramEdge };
const DiagramHoverContext = createContext<{
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
} | null>(null);
const edgeLabelRadius = Number.parseFloat(tokens.radius.base);
const cameraMoveMs = Number.parseInt(tokens.motion.reveal, 10);
const edgeLabelPadding: [number, number] = [
  Number.parseFloat(tokens.space["2"]),
  Number.parseFloat(tokens.space["1"]),
];
const minFitZoom = 0.14;
const graphLabels = {
  "node.a11yDescription.keyboardDisabled": "Нажми Enter или пробел, чтобы открыть узел.",
  "edge.a11yDescription.default": "Нажми Enter или пробел, чтобы открыть связь.",
};

function cameraDuration(duration: number) {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : duration;
}

const operations: Record<GraphEdge["kind"], string> = {
  imports: "Импорт",
  loads: "Загрузка",
  calls: "Вызов",
  reads: "Чтение",
  writes: "Запись",
  requests: "Запрос",
  triggers: "Запуск",
  inherits: "Наследование",
  implements: "Реализация",
  references: "Внешний ключ",
};

const kindLabels = {
  group: "каталог",
  directory: "каталог",
  file: "файл",
  function: "функция",
  class: "класс",
  field: "поле",
  service: "сервис",
  storage: "хранилище",
} as const;

export function ArchitectureMap({
  map,
  evidenceById,
  onEvidence,
  scope,
  onScopeChange,
  activeNodeId: currentSelectedId,
  onSelectNode,
  trace,
  showAllLevelNodes,
  onToggleShowAll,
  onJumpToNode,
  edgeSelection,
  leftDrawerOpen = false,
  rightDrawerOpen = false,
  topInset = 0,
}: {
  map: ArchitectureGraph;
  evidenceById: ReadonlyMap<string, SourceEvidence>;
  onEvidence: (selection: EvidenceSelection, linkId: string, fromKeyboard?: boolean) => void;
  scope: MapScope;
  onScopeChange: (scope: MapScope, fromKeyboard?: boolean) => void;
  activeNodeId: string | null;
  onSelectNode: (node: GraphNode, fromKeyboard?: boolean) => void;
  trace: GraphPath | null | undefined;
  showAllLevelNodes: boolean;
  onToggleShowAll: () => void;
  onJumpToNode: (nodeId: string, fromKeyboard?: boolean) => void;
  edgeSelection: MapEdgeSelection | null;
  leftDrawerOpen?: boolean;
  rightDrawerOpen?: boolean;
  topInset?: number;
}) {
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [colorMode, setColorMode] = useState<"light" | "dark">("light");
  const [compact, setCompact] = useState(false);
  const [desktopDrawers, setDesktopDrawers] = useState(false);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const flowWrapper = useRef<HTMLDivElement>(null);
  const wasFlowHidden = useRef(false);
  const flowSize = useRef<{ width: number; height: number } | null>(null);
  const prevScopeKey = useRef("");
  const prevShowAll = useRef(false);
  const prevDrawerInsets = useRef({ left: 0, right: 0, top: 0 });
  const prevInspectedTarget = useRef<string | null>(null);
  const wasEmpty = useRef(false);
  const flowInstance = useRef<ReactFlowInstance<Node, RoutedEdge> | null>(null);

  const projected = useMemo(
    () =>
      projectMapScope(map, scope, {
        trace,
        limit: 48,
        onlyConnected: !showAllLevelNodes,
        keepNodeId: currentSelectedId,
      }),
    [map, scope, trace, showAllLevelNodes, currentSelectedId],
  );

  const scopeFile = useMemo(() => {
    if (projected.scope.level !== "file") return null;
    const targetId = projected.scope.fileId;
    return map.nodes.find(({ id }) => id === targetId) ?? null;
  }, [map.nodes, projected.scope]);

  const nodeById = useMemo(() => new Map(map.nodes.map((node) => [node.id, node])), [map.nodes]);
  const byLink = useMemo(() => new Map(projected.links.map((link) => [link.id, link])), [projected.links]);
  const inspectedLinkId = edgeSelection && ("linkId" in edgeSelection
    ? edgeSelection.linkId
    : projected.links.find(({ relations }) => relations.some(({ id }) => id === edgeSelection.relationId))?.id);

  const levelActiveId = useMemo(() => {
    if (projected.scope.level === "file") {
      return currentSelectedId ?? projected.scope.fileId;
    }
    if (!currentSelectedId) return null;
    const visible = new Set(projected.items.map(({ id }) => id));
    const fileId = findFileForNode(map, currentSelectedId);
    if (visible.has(currentSelectedId)) return currentSelectedId;
    if (fileId && visible.has(fileId)) return fileId;
    return explorerAncestors(map, findGroupForNode(map, currentSelectedId)).find(({ id }) => visible.has(id))?.id ?? null;
  }, [projected.scope, projected.items, currentSelectedId, map]);

  const diagram = useMemo(
    () =>
      layoutArchitecture(
        projected.items,
        projected.links,
        [...projected.traceEdgeIds],
        projected.highlightedIds,
        levelActiveId,
        compact,
        evidenceById,
      ),
    [projected.items, projected.links, projected.traceEdgeIds, projected.highlightedIds, levelActiveId, compact, evidenceById],
  );

  // Changing a React Flow node object clears its measured bounds, even for a class change.
  const hover = useMemo(() => {
    if (!hoveredNodeId || !diagram.nodes.some(({ id }) => id === hoveredNodeId)) return null;
    const relatedNodes = new Set([hoveredNodeId]);
    const relatedEdges = new Set<string>();
    for (const edge of diagram.edges) {
      if (edge.source === hoveredNodeId || edge.target === hoveredNodeId) {
        relatedNodes.add(edge.source);
        relatedNodes.add(edge.target);
        relatedEdges.add(edge.id);
      }
    }
    return { nodes: relatedNodes, edges: relatedEdges };
  }, [diagram, hoveredNodeId]);
  const diagramEdges = useMemo(() => inspectedLinkId
    ? diagram.edges.map((edge) => edge.id === inspectedLinkId ? { ...edge, className: "is-inspected" } : edge)
    : diagram.edges, [diagram.edges, inspectedLinkId]);

  useEffect(() => {
    const root = document.documentElement;
    const narrow = window.matchMedia(`(max-width: ${tokens.breakpoints["map-compact"]})`);
    const mobile = window.matchMedia(`(max-width: ${tokens.breakpoints.md})`);
    const syncTheme = () => setColorMode(root.dataset.theme === "dark" ? "dark" : "light");
    const syncLayout = () => {
      setCompact(narrow.matches);
      setDesktopDrawers(!mobile.matches);
    };
    syncTheme();
    syncLayout();
    narrow.addEventListener("change", syncLayout);
    mobile.addEventListener("change", syncLayout);
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      narrow.removeEventListener("change", syncLayout);
      mobile.removeEventListener("change", syncLayout);
      observer.disconnect();
    };
  }, []);

  const leftInset = desktopDrawers && leftDrawerOpen ? 380 : 0;
  const rightInset = desktopDrawers && rightDrawerOpen ? 440 : 0;
  const chromeInset = desktopDrawers ? topInset : 0;
  const leftPadding = Math.max(76, leftInset);
  const fitAllOptions = useMemo<FitViewOptions>(
    () => ({
      padding: compact
        ? "12%"
        : {
            top: `${Math.max(76, chromeInset)}px`,
            bottom: "64px",
            left: `${leftPadding}px`,
            right: `${rightInset || 24}px`,
          },
      minZoom: minFitZoom,
      maxZoom: 1.12,
    }),
    [compact, leftPadding, rightInset, chromeInset],
  );

  const initialFitViewOptions = useMemo<FitViewOptions>(() => {
    const hasDrawers = Boolean(leftInset || rightInset);
    if (projected.scope.level === "file") {
      if (diagram.nodes.length <= 12) {
        return hasDrawers ? fitAllOptions : { ...fitAllOptions, minZoom: compact ? 0.56 : 0.62 };
      }
      const targetId =
        levelActiveId && diagram.nodes.some(({ id }) => id === levelActiveId)
          ? levelActiveId
          : projected.scope.fileId;
      const options = focusFitOptions(targetId, projected.links, fitAllOptions.padding);
      return hasDrawers ? { ...options, minZoom: fitAllOptions.minZoom } : options;
    }
    if (!hasDrawers && projected.scope.level === "group" && diagram.nodes.length > 24 && projected.links.length > 0) {
      return { ...fitAllOptions, minZoom: 0.45 };
    }
    return fitAllOptions;
  }, [projected.scope, projected.links, diagram.nodes, levelActiveId, fitAllOptions, compact, leftInset, rightInset]);

  const scopeKey =
    projected.scope.level === "overview"
      ? "overview"
      : projected.scope.level === "group"
        ? "group:" + projected.scope.groupId
        : "file:" + projected.scope.groupId + ":" + projected.scope.fileId;

  const selectedNode = currentSelectedId ? nodeById.get(currentSelectedId) ?? null : null;
  const externalPivotFileId =
    projected.scope.level === "file" &&
    selectedNode &&
    scopeFile &&
    selectedNode.path !== scopeFile.path
      ? findFileForNode(map, selectedNode.id)
      : null;

  const initialFitViewRef = useRef(initialFitViewOptions);
  initialFitViewRef.current = initialFitViewOptions;
  const keepVisibleRef = useRef(keepDrawerTargetVisible);
  keepVisibleRef.current = keepDrawerTargetVisible;

  function keepDrawerTargetVisible(instance: ReactFlowInstance<Node, RoutedEdge>) {
    const wrapper = flowWrapper.current;
    if (!wrapper || (!leftInset && !rightInset && !chromeInset)) return;
    const canvas = wrapper.getBoundingClientRect();
    if (!canvas.width || !canvas.height) return;
    const workspace = wrapper.closest(".canvas-workspace");
    const sidebar = leftInset ? workspace?.querySelector("#ws-sidebar")?.getBoundingClientRect() : undefined;
    const inspector = rightInset ? workspace?.querySelector("#ws-inspector")?.getBoundingClientRect() : undefined;
    const header = chromeInset ? workspace?.querySelector(".canvas-topbar")?.getBoundingClientRect() : undefined;
    const tools = chromeInset ? workspace?.querySelector(".canvas-tools")?.getBoundingClientRect() : undefined;
    const overlays = [sidebar, inspector, header, tools];
    const { x, y, zoom } = instance.getViewport();
    const focused = wrapper.querySelector(".react-flow__node:focus")?.getAttribute("data-id");
    const focusedEdge = wrapper.querySelector(".react-flow__edge:focus")?.getAttribute("data-id");
    const link = diagram.edges.find(({ id }) => id === inspectedLinkId || id === focusedEdge);
    const nodes = instance.getNodes();
    const preferred = focused ?? levelActiveId;
    let targetIds = focused ? [focused] : link ? [link.source, link.target] : preferred ? [preferred] : [];
    const candidates = targetIds.length ? targetIds : nodes.map(({ id }) => id);
    const covered = candidates.some((id) => {
      const bounds = instance.getNodesBounds([id]);
      const left = bounds.x * zoom + x + canvas.left;
      const top = bounds.y * zoom + y + canvas.top;
      const right = left + bounds.width * zoom;
      const bottom = top + bounds.height * zoom;
      if (!bounds.width) return false;
      const clipped = targetIds.length > 0 &&
        (left < canvas.left || right > canvas.right || top < canvas.top || bottom > canvas.bottom);
      return clipped || overlays.some((panel) => panel && panel.width > 0 && panel.height > 0
        && left < panel.right && right > panel.left && top < panel.bottom && bottom > panel.top);
    });
    if (!covered) return;
    const padding = {
      top: Math.max(76, chromeInset),
      bottom: 64,
      left: Math.max(76, (sidebar?.right ?? canvas.left) - canvas.left),
      right: inspector?.width ? canvas.right - inspector.left : 24,
    };
    if (link && targetIds.length > 1) {
      const bounds = instance.getNodesBounds(targetIds);
      const fitsWidth = bounds.width * minFitZoom <= canvas.width - padding.left - padding.right;
      const fitsHeight = bounds.height * minFitZoom <= canvas.height - padding.top - padding.bottom;
      if (!fitsWidth || !fitsHeight) targetIds = [link.source];
    }
    void instance.fitView({
      ...fitAllOptions,
      padding: {
        top: `${padding.top}px`,
        bottom: `${padding.bottom}px`,
        left: `${padding.left}px`,
        right: `${padding.right}px`,
      },
      ...(targetIds.length ? { nodes: targetIds.map((id) => ({ id })) } : {}),
    });
  }

  useEffect(() => {
    flowSize.current = null;
  }, [compact]);

  useEffect(() => {
    const wrapper = flowWrapper.current;
    if (!wrapper || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width === 0 || rect.height === 0) {
        wasFlowHidden.current = true;
        return;
      }
      const { width, height } = rect;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const previous = flowSize.current;
        flowSize.current = { width, height };
        const fit = wasFlowHidden.current && !previous;
        wasFlowHidden.current = false;
        const instance = flowInstance.current;
        if (!instance) return;
        if (fit) {
          void instance.fitView(initialFitViewRef.current).then(() => {
            setZoomPercent(Math.round(instance.getViewport().zoom * 100));
          });
        } else if (previous && (previous.width !== width || previous.height !== height)) {
          const { x, y, zoom } = instance.getViewport();
          void instance.setViewport({ x: x + (width - previous.width) / 2, y: y + (height - previous.height) / 2, zoom })
            .then(() => {
              if (width < previous.width || height < previous.height) keepVisibleRef.current(instance);
            });
        }
      });
    });
    observer.observe(wrapper);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [diagram.nodes.length]);

  useEffect(() => {
    const previousInsets = prevDrawerInsets.current;
    const insetsChanged = leftInset > previousInsets.left || rightInset > previousInsets.right
      || chromeInset > previousInsets.top;
    const releaseMobileInsets = !desktopDrawers && Boolean(previousInsets.left || previousInsets.right);
    const inspectedTarget = inspectedLinkId ?? levelActiveId;
    const inspectionChanged = Boolean(inspectedTarget && inspectedTarget !== prevInspectedTarget.current);
    prevDrawerInsets.current = { left: leftInset, right: rightInset, top: chromeInset };
    prevInspectedTarget.current = inspectedTarget;
    if (prevScopeKey.current !== scopeKey) {
      prevScopeKey.current = scopeKey;
      prevShowAll.current = showAllLevelNodes;
      wasEmpty.current = diagram.nodes.length === 0;
      if (diagram.nodes.length === 0) flowInstance.current = null;
      return;
    }
    if (diagram.nodes.length === 0) {
      flowInstance.current = null;
      wasEmpty.current = true;
      prevShowAll.current = showAllLevelNodes;
      return;
    }
    if (wasEmpty.current) {
      wasEmpty.current = false;
      prevShowAll.current = showAllLevelNodes;
      return;
    }
    const showAllChanged = prevShowAll.current !== showAllLevelNodes;
    if (!showAllChanged && !insetsChanged && !releaseMobileInsets && !inspectionChanged) return;
    const frame = requestAnimationFrame(() => {
      prevShowAll.current = showAllLevelNodes;
      const instance = flowInstance.current;
      if (instance && (showAllChanged || releaseMobileInsets) && flowWrapper.current?.clientWidth) {
        void instance.fitView(initialFitViewOptions).then(() => {
          setZoomPercent(Math.round(instance.getViewport().zoom * 100));
        });
      } else if (instance) keepVisibleRef.current(instance);
    });
    return () => cancelAnimationFrame(frame);
  }, [scopeKey, showAllLevelNodes, diagram.nodes.length, initialFitViewOptions, desktopDrawers,
    leftInset, rightInset, chromeInset, inspectedLinkId, levelActiveId]);

  function openNode(id: string, fromKeyboard = false) {
    setHoveredNodeId(null);
    if (findExplorerGroup(map, id)) {
      onScopeChange({ level: "group", groupId: id }, fromKeyboard);
      return;
    }

    const node = nodeById.get(id);
    if (!node) return;
    if (node.kind === "directory") {
      onJumpToNode(id, fromKeyboard);
      return;
    }

    onSelectNode(node, fromKeyboard);

    if (node.kind === "file") {
      if (projected.scope.level === "file" && projected.scope.fileId === node.id) return;
      const groupId = findGroupForNode(map, node.id);
      onScopeChange({ level: "file", groupId, fileId: node.id });
    }
  }

  function describe(edge: GraphEdge) {
    function endpoint(id: string) {
      const node = nodeById.get(id);
      if (!node) return id;
      if (node.kind === "directory") return (node.path || ".") + "/";
      return node.kind === "file" ? node.path : node.path + " · " + node.name;
    }
    return endpoint(edge.source) + " → " + endpoint(edge.target) + " · " + edge.label;
  }

  function routeFor(edge: GraphEdge) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    return {
      fromName: sourceNode?.name ?? edge.source,
      fromPath: sourceNode?.path ?? edge.source,
      toName: targetNode?.name ?? edge.target,
      toPath: targetNode?.path ?? edge.target,
      action: edge.label,
    };
  }

  function openEdges(edges: GraphEdge[], linkId: string, fromKeyboard: boolean) {
    if (edges.length === 1) {
      onEvidence({
        label: describe(edges[0]),
        route: routeFor(edges[0]),
        ids: edges[0].evidenceIds,
        profiles: edges[0].condition?.profiles,
      }, linkId, fromKeyboard);
    } else if (edges.length) {
      onEvidence({
        label: "Связи между частями",
        relations: edges.map((edge) => ({
          id: edge.id,
          label: describe(edge),
          route: routeFor(edge),
          ids: edge.evidenceIds,
          profiles: edge.condition?.profiles,
        })),
      }, linkId, fromKeyboard);
    }
  }

  function openDiagramEdge(id: string, fromKeyboard = false) {
    const link = byLink.get(id);
    if (link) openEdges(link.relations, id, fromKeyboard);
  }

  function activateDiagramItem(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.key !== "Enter" && event.key !== " ") || !(event.target instanceof Element)) return;
    const item = event.target.closest(".react-flow__node, .react-flow__edge");
    const id = item?.getAttribute("data-id");
    if (!item || !id) return;
    event.preventDefault();
    event.stopPropagation();
    if (item.classList.contains("react-flow__node")) openNode(id, true);
    else openDiagramEdge(id, true);
  }

  function zoomIn() {
    const instance = flowInstance.current;
    if (!instance) return;
    void instance.zoomIn({ duration: cameraDuration(cameraMoveMs) }).then(() => {
      setZoomPercent(Math.round(instance.getViewport().zoom * 100));
    });
  }

  function zoomOut() {
    const instance = flowInstance.current;
    if (!instance) return;
    void instance.zoomOut({ duration: cameraDuration(cameraMoveMs) }).then(() => {
      setZoomPercent(Math.round(instance.getViewport().zoom * 100));
    });
  }

  function fitAll() {
    const instance = flowInstance.current;
    if (!instance) return;
    void instance.fitView({ ...fitAllOptions, duration: cameraDuration(cameraMoveMs) }).then(() => {
      setZoomPercent(Math.round(instance.getViewport().zoom * 100));
    });
  }

  const hasIsolatedToggle =
    projected.scope.level !== "overview" && ((projected.hiddenIsolatedCount ?? 0) > 0 || showAllLevelNodes);

  return (
    <section className="canvas-map-section" aria-label="Карта по коду">
      {diagram.nodes.length > 0 ? (
        <DiagramHoverContext.Provider value={hover}>
          <div className="flow canvas-flow" ref={flowWrapper} onKeyDownCapture={activateDiagramItem}>
            <ReactFlow
              key={scopeKey + (compact ? ":compact" : "")}
              forceColorMode={colorMode}
              nodes={diagram.nodes}
              edges={diagramEdges}
              edgeTypes={edgeTypes}
              ariaLabelConfig={graphLabels}
              proOptions={{ hideAttribution: true }}
              nodesDraggable={false}
              nodesConnectable={false}
              paneDragThreshold={8}
              fitView
              fitViewOptions={initialFitViewOptions}
              minZoom={0.12}
              maxZoom={2.0}
              onInit={(instance) => {
                flowInstance.current = instance;
                setZoomPercent(Math.round(instance.getViewport().zoom * 100));
                if (leftInset || rightInset || chromeInset) {
                  requestAnimationFrame(() => {
                    if (flowInstance.current === instance) keepVisibleRef.current(instance);
                  });
                }
              }}
              onMove={(_event, viewport) => {
                setZoomPercent(Math.round(viewport.zoom * 100));
              }}
              onNodeClick={(_event, node) => openNode(node.id)}
              onNodeMouseEnter={(_event, node) => setHoveredNodeId(node.id)}
              onNodeMouseLeave={(_event, node) => setHoveredNodeId((id) => id === node.id ? null : id)}
              onEdgeClick={(_event, edge) => openDiagramEdge(edge.id)}
            >
              {diagram.nodes.length >= designContract.miniMap.minNodes && showMiniMap && !compact && (
                <MiniMap
                  ariaLabel="Мини-карта. Кликни или перетащи, чтобы переместить область просмотра"
                  nodeColor="var(--muted)"
                  maskColor="color-mix(in srgb, var(--paper) 78%, transparent)"
                  position="bottom-right"
                  pannable
                  onClick={(_event, { x, y }) => {
                    const instance = flowInstance.current;
                    if (instance) void instance.setCenter(x, y, { zoom: instance.getViewport().zoom, duration: cameraDuration(cameraMoveMs) });
                  }}
                />
              )}
            </ReactFlow>
          </div>
        </DiagramHoverContext.Provider>
      ) : (
        <div className="empty-map-state canvas-empty">
          <p className="muted">
            {projected.scope.level === "group" ? "Пустой каталог" : "На этом уровне пока нет узлов."}
          </p>
        </div>
      )}

      <div className="canvas-bottom-left">
        {diagram.legendTones.length > 0 && (
          <div className="float-pill float-legend" aria-label="Обозначения схемы">
            {diagram.legendTones.map((tone) => (
              <span key={tone} className="legend-dot-item">
                <UiIcon
                  name={
                    tone === "group"
                      ? "group"
                      : tone === "storage"
                        ? "storage"
                        : tone === "http"
                          ? "globe"
                          : tone === "code"
                            ? "function"
                            : "file"
                  }
                />
                <span>
                  {tone === "group"
                    ? "Каталог"
                    : tone === "storage"
                      ? "БД"
                      : tone === "http"
                        ? "HTTP"
                        : tone === "code"
                          ? "Символ"
                          : "Файл"}
                </span>
              </span>
            ))}
            {projected.scope.level === "file" && diagram.hasExternal && (
              <span className="legend-dot-item">
                <span className="legend-swatch-external" aria-hidden="true" />
                <span>Соседний файл</span>
              </span>
            )}
          </div>
        )}
        {projected.truncated && (
          <span className="float-pill float-note muted">
            Показаны {diagram.nodes.length} из {projected.totalCount} · остальное в поиске
          </span>
        )}
      </div>

      {(hasIsolatedToggle || externalPivotFileId) && (
        <div className="canvas-bottom-dock float-pill" role="toolbar" aria-label="Быстрые действия карты">
          {hasIsolatedToggle && (
            <button
              type="button"
              className="dock-btn"
              aria-pressed={showAllLevelNodes}
              onClick={onToggleShowAll}
            >
              Узлы без связей
              {!showAllLevelNodes && <span aria-hidden="true"> (+{projected.hiddenIsolatedCount})</span>}
            </button>
          )}
          {externalPivotFileId && (
            <button
              type="button"
              className="dock-btn is-brand"
              onClick={() => onJumpToNode(externalPivotFileId)}
            >
              Открыть {nodeById.get(externalPivotFileId)?.name}
            </button>
          )}
        </div>
      )}

      {diagram.nodes.length > 0 && (
        <div className="canvas-zoom-bar float-pill" role="toolbar" aria-label="Масштаб карты">
          {diagram.nodes.length >= designContract.miniMap.minNodes && !compact && (
            <>
              <button
                type="button"
                className="zoom-bar-btn zoom-map-btn"
                aria-label="Мини-карта"
                aria-pressed={showMiniMap}
                onClick={() => setShowMiniMap((v) => !v)}
              >
                <UiIcon name="map" />
                <span className="tool-hint" aria-hidden="true">Мини-карта</span>
              </button>
              <span className="zoom-bar-sep" aria-hidden="true" />
            </>
          )}
          <button type="button" className="zoom-bar-btn" aria-label="Отдалить" title="Отдалить" onClick={zoomOut}>
            <UiIcon name="minus" />
          </button>
          <span className="zoom-bar-value mono" aria-live="off">{zoomPercent}%</span>
          <button type="button" className="zoom-bar-btn" aria-label="Приблизить" title="Приблизить" onClick={zoomIn}>
            <UiIcon name="plus" />
          </button>
          <span className="zoom-bar-sep" aria-hidden="true" />
          <button
            type="button"
            className="zoom-bar-btn zoom-fit-btn"
            aria-label="Вся карта"
            onClick={fitAll}
          >
            <UiIcon name="fitMap" />
            <span className="tool-hint" aria-hidden="true">Вся карта</span>
          </button>
        </div>
      )}
    </section>
  );
}

function focusFitOptions(
  nodeId: string,
  links: GraphLink[] = [],
  padding: FitViewOptions["padding"] = "20%",
): FitViewOptions {
  const neighbors: string[] = [nodeId];
  for (const link of links) {
    if (link.source === nodeId && !neighbors.includes(link.target)) neighbors.push(link.target);
    else if (link.target === nodeId && !neighbors.includes(link.source)) neighbors.push(link.source);
    if (neighbors.length >= 3) break;
  }
  return {
    nodes: neighbors.map((id) => ({ id })),
    padding,
    minZoom: 0.5,
    maxZoom: 1.05,
  };
}

function DiagramNodeBox({ nodeId, ...props }: ComponentProps<"div"> & { nodeId: string }) {
  const hover = useContext(DiagramHoverContext);
  const dimmed = hover !== null && !hover.nodes.has(nodeId);
  return <div {...props} className="flow-node-box" data-hover-dimmed={dimmed || undefined} />;
}

function nodeTone(kind?: Item["kind"]): "group" | "file" | "code" | "storage" | "http" {
  if (kind === "group" || kind === "directory") return "group";
  if (kind === "storage") return "storage";
  if (kind === "service") return "http";
  if (kind === "function" || kind === "class" || kind === "field") return "code";
  return "file";
}

export function layoutArchitecture(
  items: Item[],
  links: GraphLink[],
  trace: string[],
  highlighted: ReadonlySet<string>,
  activeId?: string | null,
  compact = false,
  evidenceById?: ReadonlyMap<string, SourceEvidence>,
) {
  const drawn = items.slice(0, 60);
  const byItem = new Map(drawn.map((item) => [item.id, item]));
  const nodeWidth = Number.parseFloat(compact ? tokens.layout["map-node-compact-width"] : tokens.layout["map-node-width"]);
  const nodeHeight = Number.parseFloat(tokens.layout["map-node-height"]);
  const rankGap = Number.parseFloat(compact ? tokens.layout["map-rank-compact-gap"] : tokens.layout["map-rank-gap"]);
  const nodeGap = Number.parseFloat(compact ? tokens.layout["map-node-compact-gap"] : tokens.layout["map-node-gap"]);
  const graph = new dagre.graphlib.Graph({ multigraph: true }).setGraph({
    rankdir: compact ? "TB" : "LR",
    ranksep: rankGap,
    nodesep: nodeGap,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  const drawnLinks = links.filter(({ source, target }) => byItem.has(source) && byItem.has(target));
  const connectedIds = new Set(drawnLinks.flatMap(({ source, target }) => [source, target]));
  const connectedItems = drawn.filter(({ id }) => connectedIds.has(id));
  const isolatedItems = drawn.filter(({ id }) => !connectedIds.has(id));
  const labelLimit = compact ? 18 : 24;
  const actionFor = (relation: GraphEdge) => compact ? operations[relation.kind] : compactEdgeAction(relation);
  const parallelLabels = parallelEdgeLabels(drawnLinks, actionFor, evidenceById, labelLimit);
  const linkLabels = drawnLinks.map(({ id, relations }) => {
    const parallel = parallelLabels.get(id);
    const suffix = relations.length > 1 ? " +" + (relations.length - 1) : parallel?.visible ?? "";
    return edgeLabel(actionFor(relations[0]), suffix, labelLimit);
  });
  const positions = new Map<string, { x: number; y: number }>();
  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  if (connectedItems.length > 0) {
    for (const item of connectedItems) graph.setNode(item.id, { width: nodeWidth, height: nodeHeight });
    drawnLinks.forEach((link, index) => {
      const text = linkLabels[index];
      const width = compact
        ? Math.max(68, Math.ceil(text.length * 7.4 + 24))
        : Math.max(80, Math.ceil(text.length * 7.8 + 28));
      graph.setEdge(
        link.source,
        link.target,
        {
          width,
          height: 30,
        },
        String(index),
      );
    });
    dagre.layout(graph);
    for (const item of connectedItems) {
      const point = graph.node(item.id);
      positions.set(item.id, point);
      minX = Math.min(minX, point.x - nodeWidth / 2);
      maxX = Math.max(maxX, point.x + nodeWidth / 2);
      maxY = Math.max(maxY, point.y + nodeHeight / 2);
    }
    for (const edge of graph.edges()) {
      const route = graph.edge(edge) as { points?: { x: number; y: number }[]; y?: number };
      for (const point of route.points ?? []) maxY = Math.max(maxY, point.y + 14);
      if (typeof route.y === "number") maxY = Math.max(maxY, route.y + 14);
    }
  }
  if (isolatedItems.length > 0) {
    const stepX = nodeWidth + 42;
    const stepY = nodeHeight + 28;
    const connectedWidth = connectedItems.length > 0 ? maxX - minX : 0;
    const maxColumns = compact
      ? 2
      : connectedItems.length > 0
        ? Math.max(3, Math.min(5, Math.floor((connectedWidth + 42) / stepX)))
        : isolatedItems.length > 9 ? 4 : 3;
    const columns = connectedItems.length > 0
      ? Math.min(maxColumns, isolatedItems.length)
      : Math.min(maxColumns, Math.max(1, Math.ceil(Math.sqrt(isolatedItems.length))));
    const originX = connectedItems.length > 0 ? minX : 0;
    const originY = connectedItems.length > 0 ? maxY + 72 : 0;
    isolatedItems.forEach((item, index) => {
      positions.set(item.id, {
        x: originX + (index % columns) * stepX + nodeWidth / 2,
        y: originY + Math.floor(index / columns) * stepY + nodeHeight / 2,
      });
    });
  }
  const httpNodeIds = new Set<string>();
  for (const link of drawnLinks) {
    if (link.relations.some((relation) => relation.kind === "requests")) {
      httpNodeIds.add(link.source);
      httpNodeIds.add(link.target);
    }
  }
  const legendOrder = ["group", "file", "code", "storage", "http"] as const;
  const presentTones = new Set<(typeof legendOrder)[number]>();
  let hasExternal = false;
  const nodes: Node[] = drawn.map(({ id, name, kind, meta, external }) => {
    const position = positions.get(id)!;
    const onPath = highlighted.has(id);
    const isSelected = activeId === id;
    const active = onPath || isSelected;
    const tone = httpNodeIds.has(id) ? "http" : nodeTone(kind);
    presentTones.add(tone);
    if (external) hasExternal = true;
    const bgTint = active ? "var(--surface-selected)" : "var(--surface)";
    return {
      id,
      data: {
        label: (
          <DiagramNodeBox
            nodeId={id}
            data-kind={external ? "external" : kind}
            data-tone={tone}
            data-active={active || undefined}
          >
            <span className="flow-node-icon">
              <UiIcon
                name={
                  tone === "group"
                    ? "group"
                    : tone === "storage"
                      ? "storage"
                      : tone === "http"
                        ? "globe"
                        : tone === "code"
                          ? "function"
                          : "file"
                }
              />
            </span>
            <span className="flow-node-content">
              <span className="flow-label" title={name}>{name}</span>
              <span className="flow-meta">{meta || (kind ? kindLabels[kind] : "")}</span>
            </span>
          </DiagramNodeBox>
        ),
      },
      position: { x: position.x - nodeWidth / 2, y: position.y - nodeHeight / 2 },
      targetPosition: compact ? Position.Top : Position.Left,
      sourcePosition: compact ? Position.Bottom : Position.Right,
      ariaLabel: name + (onPath ? " · На найденном пути" : isSelected ? " · Выбран" : ""),
      style: {
        width: nodeWidth,
        height: nodeHeight,
        borderRadius: "var(--radius-base)",
        backgroundColor: bgTint,
        color: "var(--ink)",
      },
    };
  });
  const activeEdges = new Set(trace);
  const edges: RoutedEdge[] = drawnLinks.map(({ id, source, target, relations }, index) => {
    const selected = relations.some(({ id }) => activeEdges.has(id));
    const parallel = parallelLabels.get(id);
    const label = linkLabels[index];
    const route: { points: { x: number; y: number }[]; x: number; y: number } = graph.edge({
      v: source,
      w: target,
      name: String(index),
    });
    const path =
      source === target
        ? loopPath(graph.node(source), route.y)
        : smoothRoutePath(route.points);
    const stroke = selected ? "var(--ink)" : "var(--line-strong)";
    return {
      id,
      source,
      target,
      label,
      type: "routed",
      data: { path, labelX: route.x, labelY: route.y },
      ariaLabel: `${byItem.get(source)?.name ?? source} → ${byItem.get(target)?.name ?? target} · ${relations.length === 1 ? relations[0].label : `Связей: ${relations.length}`}${parallel?.accessible ?? ""}`,
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke },
      style: {
        "--xy-edge-stroke": stroke,
        "--xy-edge-stroke-width": selected ? "var(--control-graph-edge-active)" : "var(--control-graph-edge)",
      } as CSSProperties,
    };
  });
  const legendTones = legendOrder.filter((tone) => presentTones.has(tone));
  return { nodes, edges, legendTones, hasExternal };
}

const FILE_EXT_RE = /^(?:[cm]?[jt]sx?|py|rb|go|rs|c|cc|cpp|cxx|h|hh|hpp|hxx|cs|java|kt|kts|swift|php|sql|sh|bash|tf|hcl|css|html?|json|ya?ml|toml|vue|svelte)$/iu;

function compactTarget(raw: string): string {
  const trimmed = raw.trim().replace(/^['"`]|['"`]$/gu, "").replace(/^global::/u, "");
  if (!trimmed) return "";
  const withoutQuery = trimmed.split(/[?#]/u)[0];
  if (withoutQuery.includes("/") || withoutQuery.includes("\\")) {
    const clean = withoutQuery.replace(/^__DIR__\//u, "").replace(/\/+$/u, "");
    const parts = clean.split(/[/\\]+/u).filter((part) => part && part !== "." && part !== "..");
    if (!parts.length) return withoutQuery;
    const last = parts.at(-1)!;
    if (/^(?:index|__init__|mod)(?:\..+)?$/iu.test(last) && parts.length >= 2) {
      return `${parts.at(-2)}/${last}`;
    }
    return last;
  }
  if (withoutQuery.includes("::")) {
    const parts = withoutQuery.split("::").filter(Boolean);
    const last = parts.at(-1) ?? withoutQuery;
    if (last === "*" && parts.length >= 2) return `${parts.at(-2)}::*`;
    return last;
  }
  const dotParts = withoutQuery.split(".").filter(Boolean);
  if (dotParts.length >= 2) {
    const tail = dotParts.at(-1)!;
    if (tail === "*") return `${dotParts.at(-2)}.*`;
    if (FILE_EXT_RE.test(tail)) return withoutQuery;
    return tail;
  }
  return withoutQuery;
}

function compactEdgeAction(relation: GraphEdge): string {
  const label = relation.label.trim();
  const patterns: readonly [RegExp, (rest: string) => string][] = [
    [/^Импортирует\s+типы\s+(.+)$/u, (rest) => "типы " + compactTarget(rest)],
    [/^Реэкспортирует\s+типы\s+(.+)$/u, (rest) => "реэкспорт " + compactTarget(rest)],
    [/^Реэкспортирует\s+(.+)$/u, (rest) => "реэкспорт " + compactTarget(rest)],
    [/^Импортирует\s+Rust\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Импортирует\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Подключает\s+Rust-модуль\s+(.+)$/u, (rest) => "mod " + compactTarget(rest)],
    [/^Подключает\s+заголовок\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Подключает\s+PHP-файл(?:\s+из)?\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Подключает\s+Shell-файл\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Подключает\s+модуль\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Подключает\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Загружает\s+(?:скрипт|таблицу\s+стилей)\s+(.+)$/u, (rest) => compactTarget(rest)],
    [/^Внешний\s+ключ\s*→\s*(.+)$/u, (rest) => "FK → " + rest.trim()],
    [/^Читает\s+выход\s+(?:module\.)?(.+)$/u, (rest) => rest.trim()],
    [/^Читает\s+таблицу\s+(.+)$/u, (rest) => "читает " + rest.trim()],
    [/^(?:Изменяет|Пишет(?:\s+в)?)\s+таблицу\s+(.+)$/u, (rest) => "пишет " + rest.trim()],
  ];
  for (const [pattern, format] of patterns) {
    const match = pattern.exec(label);
    if (match) {
      const compactText = format(match[1]).trim();
      if (compactText) return compactText;
    }
  }
  return label || operations[relation.kind];
}

function edgeLabel(action: string, suffix = "", maxLength = 24) {
  const limit = Math.max(4, maxLength - suffix.length);
  return (action.length > limit ? action.slice(0, limit - 1) + "…" : action) + suffix;
}

function parallelEdgeLabels(
  links: GraphLink[],
  actionFor: (relation: GraphEdge) => string,
  evidenceById?: ReadonlyMap<string, SourceEvidence>,
  maxLength = 24,
) {
  const labels = new Map<string, { visible: string; accessible: string }>();
  const action = (link: GraphLink) => actionFor(link.relations[0]);
  function locationFor(link: GraphLink) {
    const id = link.relations[0].evidenceIds.find((candidate) => evidenceById?.has(candidate));
    const evidence = id === undefined ? undefined : evidenceById?.get(id);
    if (!evidence) return;
    const lines = evidence.startLine === evidence.endLine
      ? String(evidence.startLine)
      : `${evidence.startLine}–${evidence.endLine}`;
    return {
      lines,
      reference: `${evidence.path}:${lines}`,
      fileAndLines: `${evidence.path.split("/").at(-1)}:${lines}`,
    };
  }
  const keyFor = (link: GraphLink, label: string) => JSON.stringify([link.source, link.target, label]);
  function groupByLabel(labelFor: (link: GraphLink) => string) {
    const groups = new Map<string, GraphLink[]>();
    for (const link of links) {
      if (link.relations.length !== 1) continue;
      const key = keyFor(link, labelFor(link));
      const group = groups.get(key);
      if (group) group.push(link);
      else groups.set(key, [link]);
    }
    return groups;
  }

  for (const group of groupByLabel((link) => edgeLabel(action(link), "", maxLength)).values()) {
    if (group.length < 2) continue;
    const counts = new Map<string, number>();
    const sources = group.sort((a, b) => a.id.localeCompare(b.id)).map((link) => {
      const location = locationFor(link);
      if (location) {
        counts.set(location.lines, (counts.get(location.lines) ?? 0) + 1);
        counts.set(location.fileAndLines, (counts.get(location.fileAndLines) ?? 0) + 1);
      }
      return { id: link.id, ...location };
    });
    sources.forEach(({ id, lines, fileAndLines, reference }, index) => {
      const number = "№" + (index + 1);
      let place: string | undefined;
      const maxFileRef = Math.max(8, maxLength - 12);
      if (lines && counts.get(lines) === 1) place = lines;
      else if (fileAndLines && fileAndLines.length <= maxFileRef && counts.get(fileAndLines) === 1) place = fileAndLines;
      labels.set(id, {
        visible: " · " + (place ?? number),
        accessible: " · " + (reference ?? number) + (reference && !place ? " · " + number : ""),
      });
    });
  }

  if (!labels.size) return labels;
  // Reserving space for a suffix can hide the character that distinguished two labels.
  const finalGroups = groupByLabel((link) => edgeLabel(action(link), labels.get(link.id)?.visible, maxLength));
  const reserved = new Set(finalGroups.keys());
  const collisions = [...finalGroups].filter(([, group]) => group.length > 1).sort(([a], [b]) => a.localeCompare(b));
  for (const [, group] of collisions) {
    let ordinal = 1;
    for (const link of group.sort((a, b) => a.id.localeCompare(b.id))) {
      let suffix = " · №" + ordinal++;
      let key = keyFor(link, edgeLabel(action(link), suffix, maxLength));
      while (reserved.has(key)) {
        suffix = " · №" + ordinal++;
        key = keyFor(link, edgeLabel(action(link), suffix, maxLength));
      }
      reserved.add(key);
      const reference = locationFor(link)?.reference;
      labels.set(link.id, { visible: suffix, accessible: reference ? " · " + reference + suffix : suffix });
    }
  }
  return labels;
}

function smoothRoutePath(points: { x: number; y: number }[]) {
  if (points.length <= 1) return "";
  if (points.length === 2) {
    const [a, b] = points;
    const cx = (a.x + b.x) / 2;
    return `M${a.x},${a.y} C${cx},${a.y} ${cx},${b.y} ${b.x},${b.y}`;
  }
  const commands = [`M${points[0].x},${points[0].y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    const r = Math.min(
      14,
      Math.hypot(curr.x - prev.x, curr.y - prev.y) / 2,
      Math.hypot(next.x - curr.x, next.y - curr.y) / 2,
    );
    const lenIn = Math.hypot(curr.x - prev.x, curr.y - prev.y) || 1;
    const lenOut = Math.hypot(next.x - curr.x, next.y - curr.y) || 1;
    const sx = curr.x - ((curr.x - prev.x) / lenIn) * r;
    const sy = curr.y - ((curr.y - prev.y) / lenIn) * r;
    const ex = curr.x + ((next.x - curr.x) / lenOut) * r;
    const ey = curr.y + ((next.y - curr.y) / lenOut) * r;
    commands.push(`L${sx},${sy} Q${curr.x},${curr.y} ${ex},${ey}`);
  }
  const last = points[points.length - 1];
  commands.push(`L${last.x},${last.y}`);
  return commands.join(" ");
}

function loopPath(node: { x: number; y: number; height: number }, labelY: number) {
  const bottom = node.y + node.height / 2;
  const outer = labelY - 6;
  return `M${node.x + 18},${bottom} C${node.x + 44},${outer} ${node.x - 44},${outer} ${node.x - 18},${bottom}`;
}

function DiagramEdge({ id, data, label, markerEnd, style }: EdgeProps<RoutedEdge>) {
  const hover = useContext(DiagramHoverContext);
  if (!data) return null;
  const dimmed = hover !== null && !hover.edges.has(id);
  return (
    <g data-hover-dimmed={dimmed || undefined}>
      <BaseEdge
        id={id}
        path={data.path}
        label={label}
        labelX={data.labelX}
        labelY={data.labelY}
        labelShowBg
        labelBgPadding={edgeLabelPadding}
        labelBgBorderRadius={edgeLabelRadius}
        markerEnd={markerEnd}
        style={style}
      />
    </g>
  );
}
