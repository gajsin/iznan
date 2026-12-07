"use client";

import { useCallback, useRef, useState } from "react";
import { IznanMark } from "./brand-header.js";
import { HighlightedCodeLine } from "./code-highlight.js";
import { useAutoCycle } from "./scene-loop.js";
import {
  SELF_MAP_SCENARIOS,
  SELF_MAP_SNIPPETS,
  type PreviewNode,
  type PreviewTone,
} from "./self-map-preview.js";
import { UiIcon } from "./ui-icon.js";

const STAGE_W = 620;
const STAGE_H = 360;
const NODE_HALF_W = 100;
const NODE_HALF_H = 27;

type Scenario = (typeof SELF_MAP_SCENARIOS)[number];
type Selection = { kind: "edge"; id: string; animate?: true } | { kind: "node"; id: string };

function defaultSelection(scenario: Scenario): Selection {
  return { kind: "edge", id: scenario.defaultEdgeId };
}

function getSelection(scenario: Scenario, selection: Selection) {
  const edge = selection.kind === "edge" ? scenario.edges.find(({ id }) => id === selection.id) : undefined;
  const node = scenario.nodes.find(({ id }) => id === (selection.kind === "node" ? selection.id : edge?.focusNodeId));
  return { edge, node, snippetKey: edge?.snippetKey ?? node?.snippetKey ?? "static-map-extract" };
}

function edgeGeometry(from: PreviewNode, to: PreviewNode) {
  let x1 = (from.x / 100) * STAGE_W;
  let y1 = (from.y / 100) * STAGE_H;
  let x2 = (to.x / 100) * STAGE_W;
  let y2 = (to.y / 100) * STAGE_H;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const horizontal = Math.abs(dx) > 40;

  if (horizontal) {
    x1 += Math.sign(dx) * (NODE_HALF_W + 2);
    x2 -= Math.sign(dx) * (NODE_HALF_W + 6);
  } else {
    y1 += Math.sign(dy) * (NODE_HALF_H + 2);
    y2 -= Math.sign(dy) * (NODE_HALF_H + 7);
  }

  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const d = horizontal
    ? `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
    : `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;

  const labelY = horizontal && Math.abs(dy) > 20 ? y1 * 0.25 + y2 * 0.75 : my;
  const labelX = horizontal && Math.abs(dy) > 20 ? x1 * 0.55 + x2 * 0.45 : mx;

  return {
    d,
    axis: horizontal ? (Math.abs(dy) <= 20 ? "horizontal" : labelY > STAGE_H * 0.6 ? "lower-horizontal" : "mid-horizontal") : "vertical",
    lxPct: (labelX / STAGE_W) * 100,
    lyPct: (labelY / STAGE_H) * 100,
  };
}

function toneIcon(tone: PreviewTone) {
  return tone === "storage" ? ("storage" as const) : ("file" as const);
}

export function InteractivePreview() {
  const [scenarioIndex, setScenarioIndex] = useState(0);
  const [selections, setSelections] = useState(() => SELF_MAP_SCENARIOS.map(defaultSelection));
  const sourceLineRef = useRef<HTMLDivElement>(null);
  const scenario = SELF_MAP_SCENARIOS[scenarioIndex];

  const selectScenario = useCallback((index: number) => {
    setScenarioIndex(index);
    setSelections((choices) => {
      const next = [...choices];
      next[index] = defaultSelection(SELF_MAP_SCENARIOS[index]);
      return next;
    });
  }, []);

  const cycle = useAutoCycle(SELF_MAP_SCENARIOS.length, "--motion-scene", scenarioIndex, selectScenario);
  const { snippetKey } = getSelection(scenario, selections[scenarioIndex]);
  const snippet = SELF_MAP_SNIPPETS[snippetKey];
  const activeLine = snippet.lines.find(({ n }) => n === snippet.highlightLine);

  function choose(next: Selection) {
    cycle.pause();
    setSelections((choices) => {
      const updated = [...choices];
      updated[scenarioIndex] = next;
      return updated;
    });
  }

  function showSourceLine() {
    cycle.pause();
    const line = sourceLineRef.current;
    if (!line) return;
    line.focus({ preventScroll: true });
    line.scrollIntoView({ block: "center" });
  }

  return (
    <section
      ref={cycle.ref}
      id="preview"
      className="interactive-preview"
      aria-labelledby="preview-title"
      tabIndex={-1}
      data-cycling={cycle.running || undefined}
      {...cycle.interactionProps}
    >
      <h2 id="preview-title" className="sr-only">
        Пример карты на коде IZNAN
      </h2>

      <div className="preview-scenarios" role="group" aria-label="Сценарии на карте IZNAN">
        {SELF_MAP_SCENARIOS.map((item, index) => {
          const isActive = index === scenarioIndex;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={isActive}
              className={"preview-tab" + (isActive ? " is-active" : "")}
              onClick={() => {
                cycle.pause();
                selectScenario(index);
              }}
            >
              <span className="preview-tab-track" aria-hidden="true">
                {isActive && (
                  <span
                    key={`${item.id}-${cycle.running ? "run" : "hold"}`}
                    className="preview-tab-progress"
                    data-static={!cycle.running || undefined}
                  />
                )}
              </span>
              <span className="preview-tab-title">{item.label}</span>
              <span className="preview-tab-desc muted">{item.description}</span>
            </button>
          );
        })}
      </div>

      <div className="preview-frame">
        <div className="preview-chrome">
          <div className="preview-chrome-left">
            <span className="preview-chrome-brand" aria-hidden="true">
              <IznanMark />
              <span className="t-label">iznan</span>
            </span>
            <span className="preview-chrome-crumb mono">{scenario.crumb}</span>
          </div>
          <div className="preview-chrome-right" aria-hidden="true">
            <span className="preview-chrome-badge t-caption muted">
              <UiIcon name="download" />
              <span>.md</span>
            </span>
          </div>
        </div>

        {activeLine && (
          <div className="preview-compact-proof">
            <div className="preview-compact-path t-caption muted">
              <span>{snippet.path}</span>
              <span>строка {activeLine.n}</span>
            </div>
            <code className="preview-compact-line">
              <HighlightedCodeLine line={activeLine.text.trim()} path={snippet.path} />
            </code>
          </div>
        )}

        <div className="preview-split">
          <div className="preview-pane preview-pane-canvas">
            <div className="preview-stage-scroll" role="region" aria-label="Схема связей" tabIndex={0}>
              <div className="preview-stage">
                <PreviewGraph
                  key={scenario.id}
                  scenario={scenario}
                  selection={selections[scenarioIndex]}
                  choose={choose}
                />
              </div>
            </div>
            <p className="preview-canvas-hint muted">
              Реальный вывод анализатора на коде IZNAN. Выбери узел или связь.
            </p>
            <button type="button" className="preview-source-jump" onClick={showSourceLine}>
              К строке {snippet.highlightLine}
              <UiIcon name="chevronDown" />
            </button>
          </div>

          <div className="preview-pane preview-pane-code">
            <PreviewInspector
              key={snippetKey}
              snippet={snippet}
              sourceLineRef={sourceLineRef}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function PreviewGraph({ scenario, selection, choose }: {
  scenario: Scenario;
  selection: Selection;
  choose: (next: Selection) => void;
}) {
  const { edge: activeEdge, node: activeNode } = getSelection(scenario, selection);
  const nodeById = new Map(scenario.nodes.map((node) => [node.id, node]));
  const edgeShapes = scenario.edges.flatMap((edge) => {
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    return from && to ? [{ edge, from, to, ...edgeGeometry(from, to) }] : [];
  });
  const arrowId = "preview-arrow-" + scenario.id;
  const activeArrowId = arrowId + "-active";

  return (
    <div className="preview-graph-scene">
      <ul className="sr-only" aria-label="Связи на карте">
        {edgeShapes.map(({ edge, from, to }) => (
          <li key={edge.id}>
            {from.label} → {to.label}: {edge.label}
          </li>
        ))}
      </ul>

      <svg
        viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
        preserveAspectRatio="none"
        className="preview-svg"
        aria-hidden="true"
      >
        <defs>
          <marker
            id={arrowId}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 1 2 L 9 5 L 1 8 z" fill="var(--line-strong)" />
          </marker>
          <marker
            id={activeArrowId}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 1 2 L 9 5 L 1 8 z" fill="var(--ink)" />
          </marker>
        </defs>
        {edgeShapes.map(({ edge, d }) => {
          const isTracing = selection.kind === "edge" && selection.animate && edge.id === selection.id;
          const isFocused = activeEdge
            ? edge.id === activeEdge.id
            : activeNode
              ? edge.from === activeNode.id || edge.to === activeNode.id
              : false;
          const markerId = isFocused ? "url(#" + activeArrowId + ")" : "url(#" + arrowId + ")";
          return (
            <g key={edge.id} className={"preview-svg-edge" + (isFocused ? " is-active" : "")}>
              <path
                className="preview-svg-path"
                d={d}
                fill="none"
                pathLength={1}
                stroke="currentColor"
                markerEnd={markerId}
                data-tracing={isTracing || undefined}
              />
            </g>
          );
        })}
      </svg>

      {edgeShapes.map(({ edge, from, to, axis, lxPct, lyPct }) => {
        const isSelected = selection.kind === "edge" && edge.id === selection.id;
        const isConnected = selection.kind === "node" && (edge.from === selection.id || edge.to === selection.id);
        return (
          <button
            key={edge.id}
            type="button"
            className={
              "preview-edge-btn" +
              (isSelected ? " is-selected" : "") +
              (isConnected ? " is-connected" : "")
            }
            data-axis={axis}
            style={{ left: `${lxPct}%`, top: `${lyPct}%` }}
            aria-pressed={isSelected}
            aria-label={`Связь ${from.label} → ${to.label}: ${edge.label}`}
            onClick={() => choose({ kind: "edge", id: edge.id, animate: true })}
          >
            <span className="preview-edge-pill">{edge.label}</span>
          </button>
        );
      })}

      {scenario.nodes.map((node) => {
        const isSelected = activeNode?.id === node.id;
        const isNeighbor = activeEdge
          ? (activeEdge.from === node.id || activeEdge.to === node.id) && !isSelected
          : false;
        return (
          <button
            key={node.id}
            type="button"
            className={
              "preview-stage-node" +
              (isSelected ? " is-selected" : "") +
              (isNeighbor ? " is-neighbor" : "")
            }
            style={{ left: `${node.x}%`, top: `${node.y}%` }}
            aria-pressed={isSelected}
            aria-label={`${node.label} — ${node.meta}`}
            onClick={() => choose({ kind: "node", id: node.id })}
          >
            <span className="preview-node-icon" aria-hidden="true">
              <UiIcon name={toneIcon(node.tone)} />
            </span>
            <span className="preview-node-text">
              <span className="preview-node-name">{node.label}</span>
              <span className="preview-node-role">{node.meta}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function PreviewInspector({ snippet, sourceLineRef }: {
  snippet: (typeof SELF_MAP_SNIPPETS)[string];
  sourceLineRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="preview-inspector-panel">
      <div className="preview-code-header">
        <span className="preview-inspector-title">{snippet.title}</span>
        <span className="preview-range mono">строка {snippet.highlightLine}</span>
      </div>

      {snippet.fromLabel && snippet.toLabel && (
        <div className="preview-route">
          <div className="preview-route-row">
            <span className="preview-route-tag">От</span>
            <span className="preview-route-path">{snippet.fromLabel}</span>
          </div>
          <div className="preview-route-row">
            <span className="preview-route-tag">Куда</span>
            <span className="preview-route-path">{snippet.toLabel}</span>
          </div>
        </div>
      )}

      <div className="preview-code-path mono">{snippet.path}</div>

      <div className="preview-code-table" role="region" aria-label={`Исходник ${snippet.path}`}>
        {snippet.lines.map((line) => {
          const isFocus = line.n === snippet.highlightLine;
          return (
            <div
              key={line.n}
              ref={isFocus ? sourceLineRef : undefined}
              tabIndex={isFocus ? -1 : undefined}
              className={"preview-code-row" + (isFocus ? " is-focus" : "")}
            >
              <span className="preview-code-gutter" aria-hidden="true">{line.n}</span>
              <span className="preview-code-text">
                {line.text ? <HighlightedCodeLine line={line.text} path={snippet.path} /> : " "}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
