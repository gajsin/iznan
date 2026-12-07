"use client";

import { useCallback, useState } from "react";
import { HighlightedCodeLine } from "./code-highlight.js";
import { useAutoCycle } from "./scene-loop.js";
import { IZNAN_LANGUAGE_GROUPS, METHOD_STEPS, SELF_MAP_SNIPPETS } from "./self-map-preview.js";
import { UiIcon } from "./ui-icon.js";

export function MethodProof() {
  const [stepIndex, setStepIndex] = useState(0);
  const [manual, setManual] = useState(false);

  const selectStep = useCallback((index: number) => {
    setStepIndex(index);
  }, []);

  const cycle = useAutoCycle<HTMLDivElement>(METHOD_STEPS.length, "--motion-scene-short", stepIndex, selectStep);
  const activeStep = METHOD_STEPS[stepIndex];
  const snippet = SELF_MAP_SNIPPETS[activeStep.snippetKey];

  return (
    <div
      ref={cycle.ref}
      className="method-bento"
      data-cycling={cycle.running || undefined}
      {...cycle.interactionProps}
    >
      <div className="method-steps" role="group" aria-label="Этапы локального разбора">
        {METHOD_STEPS.map((step, index) => {
          const isActive = index === stepIndex;
          return (
            <button
              key={step.id}
              type="button"
              className={"method-step" + (isActive ? " is-active" : "")}
              aria-pressed={isActive}
              aria-controls="method-proof-source"
              onClick={() => {
                cycle.pause();
                setManual(true);
                selectStep(index);
              }}
            >
              <span className="method-step-icon" aria-hidden="true">
                <UiIcon name={step.icon} />
              </span>
              <span className="method-step-copy">
                <span className="method-step-title">{step.title}</span>
                <span className="method-step-body muted">{step.summary}</span>
              </span>
              {isActive && (
                <span className="method-step-track" aria-hidden="true">
                  <span
                    key={`${step.id}-${cycle.running ? "run" : "hold"}`}
                    className="method-step-progress"
                    data-static={!cycle.running || undefined}
                  />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <article id="method-proof-source" className="method-proof">
        <div className="method-proof-head">
          <h3 className="method-row-title">{snippet.title}</h3>
          <div className="method-proof-bar mono" role="status" aria-live={manual ? "polite" : "off"}>
            <span>{snippet.path}</span>
            <span>строка {snippet.highlightLine}</span>
          </div>
        </div>

        <div className="method-proof-code">
          {snippet.lines.map((line) => (
            <div key={line.n} className={"method-proof-line" + (line.n === snippet.highlightLine ? " is-focus" : "")}>
              <span className="method-proof-num" aria-hidden="true">{line.n}</span>
              <code><HighlightedCodeLine line={line.text} path={snippet.path} /></code>
            </div>
          ))}
        </div>

        <div className="method-langs">
          <div className="method-langs-head">
            <h3 className="t-label">17 языков локально</h3>
            <span className="t-caption muted">Tree-sitter WASM + parse5 для HTML</span>
          </div>
          <div className="lang-groups">
            {IZNAN_LANGUAGE_GROUPS.map((group) => (
              <div key={group.label} className="lang-group">
                <span className="t-caption muted">{group.label}</span>
                <ul className="lang-matrix" aria-label={group.label} role="list">
                  {group.items.map((lang) => (
                    <li key={lang} className="lang-matrix-item">{lang}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </article>
    </div>
  );
}
