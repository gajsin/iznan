"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import tokens from "../../design-system/tokens.json" with { type: "json" };
import type { GraphSummary } from "../domain/graph.js";
import type { SourceEvidence } from "../domain/map-schema.js";
import type { EvidenceFragment } from "../domain/project.js";
import { getEvidence } from "../browser/projects.js";
import { HighlightedCodeLine } from "./code-highlight.js";
import { errorMessage } from "./error-message.js";
import { UiIcon } from "./ui-icon.js";
import { ChoiceField } from "./choice-field.js";

type EvidenceRouteInfo = {
  fromName: string;
  fromPath: string;
  toName: string;
  toPath: string;
  action: string;
};

type SourceChoice = {
  label: string;
  subtitle?: string;
  route?: EvidenceRouteInfo;
  ids: string[];
  reason?: string | null;
  profiles?: string[];
};

export type EvidenceSelection = SourceChoice | { label: string; relations: (SourceChoice & { id: string })[] };

export type EvidenceSummary = {
  languages: string[];
  filesCount: number;
  analyzedCount: number;
  symbolsCount: number;
  edgesCount: number;
  gapsCount: number;
  entryFiles: GraphSummary["entryFiles"];
  onOpenEntry: (entry: { id: string; groupId: string }) => void;
  createdAt: number;
  archiveSha256: string;
};

const codeRevealMs = Number.parseInt(tokens.motion.reveal, 10);

export function EvidencePanel({
  projectId,
  snapshotId,
  evidenceById,
  selection,
  summary,
  summaryAction,
  onSelectRelation,
  onResetSelection,
  onClose,
}: {
  projectId: string;
  snapshotId: string;
  evidenceById: ReadonlyMap<string, SourceEvidence>;
  selection: EvidenceSelection | null;
  summary: EvidenceSummary;
  summaryAction?: ReactNode;
  onSelectRelation: (id: string) => void;
  onResetSelection: () => void;
  onClose?: () => void;
}) {
  const codeViewRef = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState(0);
  const [relation, setRelation] = useState(0);
  const [open, setOpen] = useState<{ id: string; value: EvidenceFragment } | { id: string; error: string } | null>(null);
  const [page, setPage] = useState(0);
  const [wrapLines, setWrapLines] = useState(true);
  const sources = selection && "relations" in selection ? selection.relations[relation] : selection;
  const id = sources?.ids[choice];
  const evidence = id ? evidenceById.get(id) : undefined;

  useEffect(() => {
    if (!evidence) return;
    const { id } = evidence;
    let active = true;
    getEvidence(projectId, snapshotId, evidence, 8)
      .then((value) => {
        if (active) {
          setOpen(value ? { id, value } : { id, error: "Исходник не найден в сохранённом снимке." });
        }
      })
      .catch((cause) => {
        if (active) setOpen({ id, error: errorMessage(cause) });
      });
    return () => { active = false; };
  }, [evidence, projectId, snapshotId]);

  const current = open && open.id === id ? open : null;
  const value = current && "value" in current ? current.value : null;
  const error = current && "error" in current ? current.error : "";

  useEffect(() => {
    if (!value || error) return;
    const codeEl = codeViewRef.current;
    if (!codeEl) return;
    const focusRow = codeEl.querySelector<HTMLElement>(".is-evidence-focus");
    if (focusRow) {
      const targetTop = Math.max(0, focusRow.offsetTop - codeEl.clientHeight / 2 + focusRow.clientHeight / 2);
      codeEl.scrollTop = targetTop;
    } else {
      codeEl.scrollTop = 0;
    }
    if (typeof codeEl.animate !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = codeEl.animate(
      [{ opacity: 0.78, transform: `translateY(${tokens.space["1"]})` }, { opacity: 1, transform: "translateY(0)" }],
      { duration: codeRevealMs, easing: tokens.motion.ease },
    );
    return () => animation.cancel();
  }, [value?.id, page, error, wrapLines]);

  function select(index: number, nextId = sources?.ids[index]) {
    setChoice(index);
    setPage(0);
    if (nextId !== id) setOpen(null);
  }

  const batch = 150;
  const useContextWindow = Boolean(value && value.lines.length <= 40 && value.contextLines?.length && value.contextStartLine);
  const displayLines = useContextWindow ? value!.contextLines! : value?.lines ?? [];
  const displayStart = useContextWindow ? value!.contextStartLine! : value?.startLine ?? 1;
  const displayEnd = displayStart + displayLines.length - 1;

  const activeRoute = sources?.route;
  const importedAt = new Date(summary.createdAt).toISOString();
  const headingText = !selection ? "Сводка снимка" : activeRoute?.action ?? selection.label;
  const subtitleText = selection && !("relations" in selection) ? selection.subtitle : undefined;

  return (
    <aside className="panel source-panel" aria-label="Основания">
      <div className="evidence-head">
        <div className="evidence-title-group">
          <h2 tabIndex={-1} title={selection?.label}>{headingText}</h2>
          {subtitleText && (
            <span className="evidence-subtitle mono" title={subtitleText}>{subtitleText}</span>
          )}
        </div>
        <div className="evidence-head-actions">
          {selection && (
            <button type="button" className="btn-inline" onClick={onResetSelection}>
              К сводке
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="drawer-close-btn"
              aria-label="Скрыть панель исходников"
              title="Скрыть панель"
              onClick={onClose}
            >
              <UiIcon name="close" />
            </button>
          )}
        </div>
      </div>

      {!selection ? (
        <div className="stack summary-box">
          <dl className="summary-metrics">
            <div className="summary-stat">
              <dt>Файлов разобрано</dt>
              <dd className="mono">{summary.analyzedCount} / {summary.filesCount}</dd>
            </div>
            <div className="summary-stat">
              <dt>Символов</dt>
              <dd className="mono">{summary.symbolsCount}</dd>
            </div>
            <div className="summary-stat">
              <dt>Связей в коде</dt>
              <dd className="mono">{summary.edgesCount}</dd>
            </div>
            <div className="summary-stat">
              <dt>Неустановленные связи</dt>
              <dd className="mono">{summary.gapsCount}</dd>
            </div>
          </dl>
          {summary.languages.length > 0 && (
            <div className="summary-langs" aria-label="Языки снимка">
              {summary.languages.map((lang) => (
                <span key={lang} className="metric-pill">{lang}</span>
              ))}
            </div>
          )}
          {summary.entryFiles.length > 0 && (
            <div className="stack">
              <h3>Файлы с наибольшим числом связей</h3>
              <ul className="entry-file-list">
                {summary.entryFiles.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      className="entry-file-btn"
                      onClick={() => summary.onOpenEntry(entry)}
                      title={entry.path}
                    >
                      <span className="entry-file-name mono">{entry.name}</span>
                      <span className="mono entry-file-count count-pill">{entry.linksCount} св.</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="muted">Выбери узел, файл или стрелку, чтобы открыть строки исходника.</p>
          <dl className="summary-snapshot">
            <div>
              <dt className="muted">Снимок проекта</dt>
              <dd className="mono">{snapshotId}</dd>
            </div>
            <div>
              <dt className="muted">Дата импорта</dt>
              <dd>
                <time dateTime={importedAt}>{importedAt.slice(0, 10)}</time>
              </dd>
            </div>
            <div>
              <dt className="muted">SHA-256 архива</dt>
              <dd className="mono">{summary.archiveSha256}</dd>
            </div>
          </dl>
          {summaryAction}
        </div>
      ) : (
        <>
          {activeRoute && (
            <div className="evidence-route" aria-label="Направление связи">
              <div className="evidence-route-row" title={activeRoute.fromPath}>
                <span className="evidence-route-tag">От</span>
                <span className="evidence-route-symbol mono">{activeRoute.fromName}</span>
                <span className="evidence-route-file mono">{shortPath(activeRoute.fromPath)}</span>
              </div>
              <div className="evidence-route-row" title={activeRoute.toPath}>
                <span className="evidence-route-tag">Куда</span>
                <span className="evidence-route-symbol mono">{activeRoute.toName}</span>
                <span className="evidence-route-file mono">{shortPath(activeRoute.toPath)}</span>
              </div>
            </div>
          )}

          {"relations" in selection && (
            <label>
              Связь ({selection.relations.length})
              <ChoiceField
                value={relation}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  const nextRelation = selection.relations[next];
                  if (!nextRelation) return;
                  setRelation(next);
                  select(0, nextRelation.ids[0]);
                  onSelectRelation(nextRelation.id);
                }}
              >
                {selection.relations.map((item, index) => {
                  const site = evidenceById.get(item.ids[0]);
                  const title = item.route
                    ? `${item.route.fromName} → ${item.route.toName} · ${item.route.action}`
                    : item.label;
                  return (
                    <option key={item.id} value={index}>
                      {title}{site ? ` (${shortPath(site.path)}:${site.startLine})` : ""}
                    </option>
                  );
                })}
              </ChoiceField>
            </label>
          )}

          {!!sources?.profiles?.length && (
            <details className="coverage-group">
              <summary className="coverage-group-summary nokey">
                <span>Профили разбора</span>
                <span className="explorer-count mono">{sources.profiles.length}</span>
                <UiIcon name="chevronDown" />
              </summary>
              <ul className="coverage-group-items">
                {sources.profiles.map((profile) => <li key={profile}>{profile}</li>)}
              </ul>
            </details>
          )}

          {sources?.ids.length && sources.reason ? <p className="muted">{sources.reason}</p> : null}

          {!sources?.ids.length ? (
            <p className="muted">{sources?.reason ?? "Для этого элемента нет доступного фрагмента."}</p>
          ) : (
            <>
              {sources.ids.length > 1 && (
                <label>
                  Основание ({sources.ids.length})
                  <ChoiceField value={choice} onChange={(event) => select(Number(event.target.value))}>
                    {sources.ids.map((evidenceId, index) => {
                      const item = evidenceById.get(evidenceId);
                      return (
                        <option key={evidenceId} value={index}>
                          {item ? `${shortPath(item.path)}:${item.startLine}` : evidenceId}
                        </option>
                      );
                    })}
                  </ChoiceField>
                </label>
              )}

              {error ? (
                <p role="alert" className="error">{error}</p>
              ) : !value ? (
                <p role="status" className="muted">Загружаем источник…</p>
              ) : (
                <>
                  <div className="code-toolbar">
                    <span className="mono code-path-badge" title={`${value.path} · строки ${value.startLine}–${value.endLine}`}>
                      {shortPath(value.path)}:{value.startLine === value.endLine ? value.startLine : `${value.startLine}–${value.endLine}`}
                    </span>
                    <button
                      type="button"
                      className="btn-inline btn-toggle"
                      aria-pressed={wrapLines}
                      onClick={() => setWrapLines((current) => !current)}
                    >
                      Перенос строк
                    </button>
                  </div>
                  <div
                    ref={codeViewRef}
                    role="region"
                    aria-label="Строки исходника"
                    tabIndex={0}
                    className={wrapLines ? "code-view code-view-wrap mono" : "code-view mono"}
                    data-evidence-code
                  >
                    {displayLines.slice(page * batch, (page + 1) * batch).map((line, index) => {
                      const lineNumber = displayStart + page * batch + index;
                      const isEvidence = lineNumber >= value.startLine && lineNumber <= value.endLine;
                      return (
                        <div
                          className={`code-row${useContextWindow && isEvidence ? " is-evidence-focus" : ""}`}
                          key={lineNumber}
                        >
                          <span className="code-gutter">
                            <span className="sr-only">{isEvidence ? "Основание, строка " : "Контекст, строка "}</span>
                            {lineNumber}
                          </span>
                          <code className="code-line">
                            <HighlightedCodeLine line={line} path={value.path} />
                          </code>
                        </div>
                      );
                    })}
                  </div>
                  {displayLines.length > batch && (
                    <div className="code-pager">
                      <button type="button" className="btn-inline" disabled={page === 0} onClick={() => setPage(page - 1)}>
                        ← Назад
                      </button>
                      <span className="muted mono code-page-label">
                        {displayStart + page * batch}–{Math.min(displayEnd, displayStart + (page + 1) * batch - 1)} / {displayEnd}
                      </span>
                      <button
                        type="button"
                        className="btn-inline"
                        disabled={(page + 1) * batch >= displayLines.length}
                        onClick={() => setPage(page + 1)}
                      >
                        Далее →
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </aside>
  );
}

function shortPath(path: string) {
  const parts = path.split("/");
  return parts.length <= 2 ? path : "…/" + parts.slice(-2).join("/");
}
