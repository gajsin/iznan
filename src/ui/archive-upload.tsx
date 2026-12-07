"use client";

import { useEffect, useRef, useState } from "react";
import type { DragEvent, FormEvent, ReactNode } from "react";
import { flushSync } from "react-dom";
import { importArchive } from "../browser/import-client.js";
import { saveProject } from "../browser/projects.js";
import { errorMessage } from "./error-message.js";
import { resolveProjectsTarget } from "./recent-project.js";
import { UiIcon } from "./ui-icon.js";

type UploadAction = "upload" | "projects";
type ProjectsEntry = "header" | "upload";

type UploadProps = { maxZipBytes: number } & (
  | { mode: "landing"; renderLanding: (form: ReactNode, projectsAction: ReactNode) => ReactNode }
  | { mode: "empty-workspace" }
  | { mode: "project-menu"; onCancel: () => void }
);

export function ProjectsHeaderButton() {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => pending.current?.abort(), []);

  async function open() {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const target = await resolveProjectsTarget();
      if (request.signal.aborted) return;
      location.assign(target);
    } catch (cause) {
      if (request.signal.aborted) return;
      setError(errorMessage(cause));
      pending.current = null;
      setBusy(false);
    }
  }

  return (
    <div className="projects-entry">
      <button
        type="button"
        className="header-icon-action"
        aria-label="Проекты"
        title="Проекты"
        aria-disabled={busy || undefined}
        aria-describedby={error ? "projects-error" : undefined}
        onClick={open}
      >
        <UiIcon name="group" />
      </button>
      <span className="sr-only" role="status">{busy ? "Открываем карту…" : ""}</span>
      {error && <p id="projects-error" role="alert" className="error">{error}</p>}
    </div>
  );
}

export function ArchiveUpload(props: UploadProps) {
  const { maxZipBytes, mode } = props;
  const landing = mode === "landing";
  const projectMenu = mode === "project-menu";
  const zipLimit = `${maxZipBytes / (1024 * 1024)} МиБ`;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<UploadAction | null>(null);
  const [message, setMessage] = useState("");
  const [projectsError, setProjectsError] = useState<{ entry: ProjectsEntry; message: string } | null>(null);

  useEffect(() => {
    function syncHash() {
      const picker = fileInputRef.current;
      if (landing && window.location.hash === "#upload-archive" && picker && !picker.disabled) {
        picker.form?.scrollIntoView({ block: "nearest" });
        picker.focus({ preventScroll: true });
      }
    }
    function cancel() {
      pending.current?.abort();
      pending.current = null;
    }
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      flushSync(() => {
        setBusy(null);
        setDragging(false);
      });
      syncHash();
    }
    syncHash();
    window.addEventListener("hashchange", syncHash);
    window.addEventListener("pagehide", cancel);
    window.addEventListener("pageshow", restore);
    return () => {
      cancel();
      window.removeEventListener("hashchange", syncHash);
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("pageshow", restore);
    };
  }, [landing]);

  function begin(action: UploadAction) {
    const request = new AbortController();
    pending.current = request;
    setBusy(action);
    return request;
  }

  async function openProjects(entry: ProjectsEntry) {
    if (pending.current) return;
    const request = begin("projects");
    setProjectsError(null);
    try {
      const target = await resolveProjectsTarget();
      if (request.signal.aborted) return;
      location.assign(target);
    } catch (error) {
      if (request.signal.aborted) return;
      setProjectsError({ entry, message: errorMessage(error) });
      pending.current = null;
      setBusy(null);
    }
  }

  function resetInputValue() {
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function pickFile(file: File | null, fromDrop = false) {
    setMessage("");
    if (!file) {
      setSelectedFile(null);
      resetInputValue();
      return;
    }
    const isZip =
      file.name.toLowerCase().endsWith(".zip") ||
      file.type === "application/zip" ||
      file.type === "application/x-zip-compressed";
    if (!isZip) {
      setSelectedFile(null);
      resetInputValue();
      setMessage("Выбери файл .zip.");
      return;
    }
    if (file.size === 0) {
      setSelectedFile(null);
      resetInputValue();
      setMessage("Архив пуст.");
      return;
    }
    if (file.size > maxZipBytes) {
      setSelectedFile(null);
      resetInputValue();
      setMessage(`Архив больше ${zipLimit}.`);
      return;
    }
    if (fromDrop && fileInputRef.current) {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      fileInputRef.current.files = transfer.files;
    }
    setSelectedFile(file);
  }

  function onDrop(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    setDragging(false);
    if (pending.current) return;
    const dropped = event.dataTransfer.files?.[0] ?? null;
    pickFile(dropped, true);
  }

  function clearFile() {
    setSelectedFile(null);
    setMessage("");
    resetInputValue();
    fileInputRef.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const file = selectedFile;
    if (!file || !file.size) {
      setMessage("Выбери ZIP-архив с исходниками проекта.");
      fileInputRef.current?.focus();
      return;
    }
    const request = begin("upload");
    setMessage("");
    setProjectsError(null);
    try {
      const name = [...file.name.replace(/\.zip$/iu, "").trim()].slice(0, 120).join("").trim() || "Проект";
      if (/[\u0000-\u001f\u007f]/u.test(name)) throw new Error("Имя проекта содержит недопустимые символы.");
      const snapshot = await importArchive(file, name, request.signal);
      request.signal.throwIfAborted();
      await saveProject(snapshot, request.signal);
      if (request.signal.aborted) return;
      const target = "/projects/" + snapshot.project.id;
      if (mode === "empty-workspace") location.replace(target);
      else location.assign(target);
    } catch (error) {
      if (request.signal.aborted) return;
      setMessage(errorMessage(error));
      pending.current = null;
      setBusy(null);
    }
  }

  const describedBy = [!projectMenu && "archive-hint", message && "archive-error"].filter(Boolean).join(" ");
  const picker = (
    <input
      ref={fileInputRef}
      id="archive"
      name="archive"
      type="file"
      accept=".zip,application/zip"
      className={projectMenu ? undefined : "dropzone-input"}
      hidden={projectMenu}
      disabled={busy !== null}
      aria-label={selectedFile ? "Заменить ZIP-архив" : "Загрузить ZIP"}
      aria-invalid={message ? true : undefined}
      aria-describedby={describedBy || undefined}
      onChange={(event) => pickFile(event.currentTarget.files?.[0] ?? null)}
    />
  );
  const pickerLabel = selectedFile ? "Заменить ZIP" : "Загрузить ZIP";
  const form = (
    <form
      id={landing ? "upload-archive" : undefined}
      className={"upload-console" + (dragging ? " is-dragging" : "")}
      onSubmit={submit}
      onDragOver={(event) => {
        event.preventDefault();
        if (!pending.current) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setDragging(false);
        }
      }}
      onDrop={onDrop}
    >
      <div className="console-actions">
        {projectMenu ? (
          <>
            {picker}
            <button
              type="button"
              className="saved-projects-upload"
              disabled={busy !== null}
              aria-describedby={describedBy || undefined}
              onClick={() => fileInputRef.current?.click()}
            >
              <UiIcon name="archive" /> {pickerLabel}
            </button>
          </>
        ) : (
          <label className={"archive-picker" + (selectedFile ? " archive-picker-filled" : "")}>
            {picker}
            <span aria-hidden="true">{pickerLabel}</span>
          </label>
        )}

        {selectedFile ? (
          <>
            <button type="submit" className="primary console-submit" disabled={busy !== null}>
              {busy === "upload" ? "Строим карту…" : "Построить карту"}
            </button>
            <button
              type="button"
              className="hero-text-action"
              disabled={busy !== null}
              onClick={props.mode === "project-menu" ? props.onCancel : clearFile}
            >
              {projectMenu ? "Отменить" : "Очистить"}
            </button>
          </>
        ) : null}
        {landing && (
          <button
            type="button"
            className="hero-text-action"
            aria-disabled={busy !== null || undefined}
            aria-describedby={projectsError?.entry === "upload" ? "projects-upload-error" : undefined}
            onClick={() => openProjects("upload")}
          >
            Проекты
          </button>
        )}
      </div>

      {!projectMenu && (
        <p id="archive-hint" className="hero-upload-hint muted">
          ZIP до {zipLimit}. Архив можно перетащить сюда.
        </p>
      )}

      <p role="status" className={selectedFile ? "console-file" : "sr-only"}>
        {selectedFile ? (
          <>
            <strong>{selectedFile.name}</strong>
            <span className="muted">{formatBytes(selectedFile.size)}</span>
          </>
        ) : ""}
      </p>
      {message && <p id="archive-error" role="alert" className="error">{message}</p>}
      {projectsError?.entry === "upload" && <p id="projects-upload-error" role="alert" className="error">{projectsError.message}</p>}
    </form>
  );

  if (props.mode !== "landing") return form;

  return props.renderLanding(form, (
    <div className="projects-entry">
      <button
        type="button"
        className="header-icon-action"
        id="saved"
        aria-label="Проекты"
        title="Проекты"
        aria-disabled={busy !== null || undefined}
        aria-describedby={projectsError?.entry === "header" ? "projects-error" : undefined}
        onClick={() => openProjects("header")}
      >
        <UiIcon name="group" />
      </button>
      <span className="sr-only" role="status">{busy === "projects" ? "Открываем карту…" : ""}</span>
      {projectsError?.entry === "header" && <p id="projects-error" role="alert" className="error">{projectsError.message}</p>}
    </div>
  ));
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return bytes + " Б";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " КиБ";
  return (bytes / (1024 * 1024)).toFixed(2) + " МиБ";
}
