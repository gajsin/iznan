"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import tokens from "../../design-system/tokens.json" with { type: "json" };

export function useAutoCycle<T extends HTMLElement = HTMLElement>(
  count: number,
  token: "--motion-scene" | "--motion-scene-short",
  activeIndex: number,
  onAdvance: (nextIndex: number) => void,
) {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [stepMs, setStepMs] = useState(() => {
    const key = token === "--motion-scene" ? "scene" : "scene-short";
    return Math.round(Number.parseInt(tokens.motion[key], 10) / Math.max(count, 1));
  });

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReducedMotion(query.matches);
    syncMotion();
    query.addEventListener("change", syncMotion);
    return () => query.removeEventListener("change", syncMotion);
  }, []);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const total = Number.parseFloat(getComputedStyle(root).getPropertyValue(token));
    if (Number.isFinite(total) && total > 0) setStepMs(Math.round(total / count));
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { rootMargin: "0px 0px -15% 0px" },
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, [count, token]);

  const running = inView && !hidden && !manualPaused && !reducedMotion;

  useEffect(() => {
    if (!running || count <= 1) return;
    const id = window.setTimeout(() => {
      onAdvance((activeIndex + 1) % count);
    }, stepMs);
    return () => window.clearTimeout(id);
  }, [running, count, stepMs, activeIndex, onAdvance]);

  const pause = useCallback(() => setManualPaused(true), []);

  const interactionProps = {
    onPointerDownCapture: pause,
  };

  return {
    ref,
    running,
    pause,
    interactionProps,
  };
}
