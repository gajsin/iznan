import type { SourceEvidence } from "../domain/map-schema.js";
import { extractEvidence } from "../domain/project.js";
import type { BrowserSnapshot, EvidenceFragment, Project, ProjectSummary } from "../domain/project.js";

let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("iznan-projects", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("summaries", { keyPath: "id" });
        request.result.createObjectStore("projects", { keyPath: "id" });
        request.result.createObjectStore("sources");
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = undefined;
        };
        resolve(db);
      };
      request.onerror = () => reject(new Error("Не удалось открыть хранилище проектов в браузере.", { cause: request.error }));
    }).catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
  }
  return opening;
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Не удалось прочитать данные проекта.", { cause: request.error }));
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => {
      const error = transaction.error;
      reject(new Error(error?.name === "QuotaExceededError"
        ? "В хранилище браузера недостаточно места. Удали ненужный проект и повтори импорт."
        : "Не удалось записать изменения в хранилище браузера.", { cause: error }));
    };
  });
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await database();
  const rows: ProjectSummary[] = await read(db.transaction("summaries").objectStore("summaries").getAll());
  return rows.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export async function getProject(id: string): Promise<Project | null> {
  const db = await database();
  return (await read(db.transaction("projects").objectStore("projects").get(id))) ?? null;
}

export async function saveProject({ project, files }: BrowserSnapshot, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const db = await database();
  signal?.throwIfAborted();
  const transaction = db.transaction(["summaries", "projects", "sources"], "readwrite");
  const result = completed(transaction);
  const cancel = () => {
    try { transaction.abort(); } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;
    }
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const { id, name, createdAt, snapshotId } = project;
    transaction.objectStore("summaries").add({ id, name, createdAt, snapshotId });
    transaction.objectStore("projects").add(project);
    const sources = transaction.objectStore("sources");
    for (const { path, text } of files) sources.add(text, [id, path]);
  } catch (error) {
    transaction.abort();
    await result.catch(() => {});
    signal?.removeEventListener("abort", cancel);
    throw error;
  }
  try {
    await result;
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export async function deleteProject(id: string): Promise<boolean> {
  const db = await database();
  const transaction = db.transaction(["summaries", "projects", "sources"], "readwrite");
  const summaries = transaction.objectStore("summaries");
  const exists = read(summaries.getKey(id));
  const result = completed(transaction);
  summaries.delete(id);
  transaction.objectStore("projects").delete(id);
  // An array key sorts after every string path for this project.
  transaction.objectStore("sources").delete(IDBKeyRange.bound([id], [id, []]));
  const [key] = await Promise.all([exists, result]);
  return key !== undefined;
}

export async function getEvidence(
  projectId: string, snapshotId: string, evidence: SourceEvidence, context = 0,
): Promise<EvidenceFragment | null> {
  const db = await database();
  const transaction = db.transaction(["summaries", "sources"]);
  const [project, text] = await Promise.all([
    read<ProjectSummary | undefined>(transaction.objectStore("summaries").get(projectId)),
    read(transaction.objectStore("sources").get([projectId, evidence.path])),
  ]);
  return project?.snapshotId === snapshotId && typeof text === "string"
    ? extractEvidence(text, evidence, context)
    : null;
}
