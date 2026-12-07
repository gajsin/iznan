"use client";

import { useEffect, useRef, useState } from "react";

type CopyState = "idle" | "copied" | "failed";

export function DsSwatch({
  title,
  value,
  token,
  note,
  fill,
  wide = false,
}: {
  title: string;
  value: string;
  token: string;
  note?: string;
  fill?: string;
  wide?: boolean;
}) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  function setTemporaryState(next: CopyState) {
    setCopyState(next);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopyState("idle"), 1400);
  }

  async function copyValue() {
    if (!navigator.clipboard?.writeText) {
      setTemporaryState("failed");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setTemporaryState("copied");
    } catch {
      setTemporaryState("failed");
    }
  }

  const statusText =
    copyState === "copied"
      ? "Скопировано"
      : copyState === "failed"
        ? "Не удалось скопировать"
        : `${value} · ${token}`;

  return (
    <button
      type="button"
      className={"ds-swatch-btn" + (wide ? " is-wide" : "")}
      onClick={copyValue}
      aria-label={`Скопировать ${title}: ${value}`}
      title={`Скопировать ${value}`}
    >
      {fill && (
        <span
          className="ds-swatch-fill"
          style={{ background: fill }}
          aria-hidden="true"
        />
      )}
      <span className="ds-swatch-title">{title}</span>
      <span className="ds-token-value t-caption mono" aria-live="polite">
        {statusText}
      </span>
      {note && <span className="ds-swatch-note muted">{note}</span>}
    </button>
  );
}
