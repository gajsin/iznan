"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { revealTheme } from "./theme-motion.js";

const STORAGE_KEY = "iznan-theme";

export function ThemeButton() {
  const [dark, setDark] = useState(false);
  const [offset, setOffset] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const transition = useRef<ReturnType<typeof revealTheme>>(null);
  const request = useRef(0);
  const requested = useRef<"light" | "dark" | null>(null);
  const drag = useRef<{ id: number; start: number; distance: number } | null>(null);
  const ignoreClickUntil = useRef(0);

  useEffect(() => {
    const root = document.documentElement;
    requested.current = root.dataset.theme === "dark" ? "dark" : "light";
    const sync = () => setDark(root.dataset.theme === "dark");
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      request.current++;
      transition.current?.skipTransition();
      transition.current = null;
      delete root.dataset.themeReveal;
      const theme = event.newValue === "dark" ? "dark" : "light";
      requested.current = theme;
      root.dataset.theme = theme;
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener("storage", onStorage);
    return () => {
      request.current++;
      transition.current?.skipTransition();
      delete root.dataset.themeReveal;
      observer.disconnect();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function toggle() {
    const anchor = button.current;
    if (!anchor) return;
    const root = document.documentElement;
    const id = ++request.current;
    transition.current?.skipTransition();
    const next = (requested.current ?? root.dataset.theme) === "dark" ? "light" : "dark";
    requested.current = next;
    const update = () => {
      if (id !== request.current) return;
      root.dataset.theme = next;
      flushSync(() => setDark(next === "dark"));
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {}
    };
    const current = revealTheme(anchor, update, () => id === request.current);
    transition.current = current;
    const clear = () => {
      if (id === request.current) transition.current = null;
    };
    current?.finished.then(clear, clear);
  }

  function release() {
    drag.current = null;
    setOffset(0);
  }

  return (
    <button
      ref={button}
      type="button"
      className="header-icon-action theme-toggle"
      aria-label={dark ? "Включить светлую тему" : "Включить тёмную тему"}
      title={dark ? "Светлая тема" : "Тёмная тема"}
      onClick={(event) => {
        if (event.detail > 0 && performance.now() < ignoreClickUntil.current) return;
        toggle();
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        drag.current = { id: event.pointerId, start: event.clientY, distance: 0 };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current?.id !== event.pointerId) return;
        drag.current.distance = Math.max(0, Math.min(48, event.clientY - drag.current.start));
        setOffset(drag.current.distance * 0.35);
      }}
      onPointerUp={(event) => {
        if (drag.current?.id !== event.pointerId) return;
        const pulled = drag.current.distance >= 28;
        release();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        if (pulled) {
          ignoreClickUntil.current = performance.now() + 350;
          toggle();
        }
      }}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <span className="theme-toggle-glyph" style={{ transform: `translateY(${offset}px)` }}>
        {dark ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
          </svg>
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M20 14A8.5 8.5 0 0 1 10 3a9 9 0 1 0 10 11Z" />
          </svg>
        )}
      </span>
    </button>
  );
}
