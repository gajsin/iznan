"use client";

import { useEffect, useState } from "react";
import { listProjects } from "../../src/browser/projects.js";
import { limits } from "../../src/domain/import-limits.js";
import { ArchiveUpload } from "../../src/ui/archive-upload.js";
import { IznanMark } from "../../src/ui/brand-header.js";
import { errorMessage } from "../../src/ui/error-message.js";
import { ThemeButton } from "../../src/ui/theme-button.js";

export default function Page() {
  const [status, setStatus] = useState<{ kind: "loading" | "empty" } | { kind: "error"; message: string }>({ kind: "loading" });

  useEffect(() => {
    let revision = 0;
    async function openProjects() {
      const current = ++revision;
      try {
        const [project] = await listProjects();
        if (current !== revision) return;
        if (project) window.location.replace("/projects/" + project.id);
        else setStatus({ kind: "empty" });
      } catch (cause) {
        if (current === revision) setStatus({ kind: "error", message: errorMessage(cause) });
      }
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void openProjects();
    }
    void openProjects();
    window.addEventListener("pageshow", restore);
    return () => {
      revision++;
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  return (
    <div className="canvas-workspace empty-workspace">
      <a className="skip-link" href="#main-content">К содержимому</a>
      <header className="canvas-topbar">
        <div className="float-identity">
          <a href="/" className="float-brand-link" aria-label="IZNAN — на главную" title="IZNAN — на главную">
            <IznanMark />
          </a>
          <h1 className="t-title">Карта</h1>
        </div>
        <ThemeButton />
      </header>
      <main id="main-content" className="flow canvas-empty" tabIndex={-1}>
        <div className="stack">
          {status.kind === "empty" ? (
            <>
              <p className="muted">Сохранённых проектов пока нет.</p>
              <ArchiveUpload maxZipBytes={limits.zipBytes} mode="empty-workspace" />
            </>
          ) : status.kind === "error" ? (
            <p className="error" role="alert">{status.message}</p>
          ) : (
            <p className="muted" role="status">Открываем карту…</p>
          )}
        </div>
      </main>
    </div>
  );
}
