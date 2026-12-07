import { expect } from "vitest";
import type { Page, Request } from "playwright-core";
import type { BrowserSnapshot, Project } from "../../src/domain/project.js";

type PendingOperation = {
  calls: number;
  release(): void;
};

type InstrumentedWindow = Window & {
  testOperation?: PendingOperation;
};

export async function holdArchiveWorker(page: Page, operation: () => Promise<void>) {
  await page.evaluate(() => {
    const target = window as InstrumentedWindow;
    const postMessage = Worker.prototype.postMessage;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const state = { calls: 0, release: () => {
      Worker.prototype.postMessage = postMessage;
      delete target.testOperation;
      release();
    } };
    target.testOperation = state;
    Worker.prototype.postMessage = function (message, options) {
      state.calls++;
      void held.then(() => Reflect.apply(postMessage, this, [message, options]));
    };
  });
  await observePendingOperation(page, operation);
}

export async function holdStorageFailure(
  page: Page,
  method: "get" | "getAll",
  operation: () => Promise<void>,
  message: string,
  store?: string,
) {
  await page.evaluate(({ method, message, store }) => {
    const target = window as InstrumentedWindow;
    const original = IDBObjectStore.prototype[method];
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const state = { calls: 0, release: () => {
      IDBObjectStore.prototype[method] = original;
      delete target.testOperation;
      release();
    } };
    target.testOperation = state;
    IDBObjectStore.prototype[method] = function (this: IDBObjectStore, ...args: unknown[]) {
      if (store && this.name !== store) return Reflect.apply(original, this, args);
      state.calls++;
      const request = Object.assign(new EventTarget(), {
        error: new DOMException(message, "UnknownError"),
        onerror: null as ((event: Event) => void) | null,
      });
      void held.then(() => {
        const event = new Event("error");
        request.dispatchEvent(event);
        request.onerror?.(event);
      });
      return request;
    } as typeof original;
  }, { method, message, store });
  await observePendingOperation(page, operation);
}

export async function abortNextWrite(page: Page) {
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof transaction>) {
      const active = Reflect.apply(transaction, this, args);
      if (args[1] === "readwrite") {
        IDBDatabase.prototype.transaction = transaction;
        queueMicrotask(() => active.abort());
      }
      return active;
    };
  });
}

async function observePendingOperation(page: Page, operation: () => Promise<void>) {
  try {
    await operation();
    await expect.poll(() => page.evaluate(() => (window as InstrumentedWindow).testOperation?.calls)).toBe(1);
  } finally {
    await page.evaluate(() => (window as InstrumentedWindow).testOperation?.release());
  }
}

export async function importProject(page: Page, base: string, name: string, archive: Buffer | string) {
  await page.goto(base);
  const file = page.locator("#archive");
  if (typeof archive === "string") await file.setInputFiles(archive);
  else await file.setInputFiles({ name: name + ".zip", mimeType: "application/zip", buffer: archive });
  const requestWrites: string[] = [];
  const context = page.context();
  const observe = (request: Request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()) || request.url().includes("/api/projects")) {
      requestWrites.push(request.method() + " " + request.url());
    }
  };
  context.on("request", observe);
  try {
    await page.getByRole("button", { name: "Построить карту", exact: true }).click();
    return await openedProjectId(page, base);
  } finally {
    context.off("request", observe);
    expect(requestWrites, "При импорте исходники остаются в браузере.").toEqual([]);
  }
}

export async function openedProjectId(page: Page, base: string) {
  await page.waitForURL((url) => url.origin === base && /^\/projects\/[^/]+$/u.test(url.pathname));
  await page.locator(".float-project-switch").waitFor();
  return new URL(page.url()).pathname.slice("/projects/".length);
}

export async function seedProject(page: Page, { project, files }: BrowserSnapshot) {
  await page.evaluate(({ project, files }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("iznan-projects", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(["summaries", "projects", "sources"], "readwrite");
      transaction.onabort = () => { db.close(); reject(transaction.error); };
      transaction.oncomplete = () => { db.close(); resolve(); };
      const { id, name, createdAt, snapshotId } = project;
      transaction.objectStore("summaries").add({ id, name, createdAt, snapshotId });
      transaction.objectStore("projects").add(project);
      const sources = transaction.objectStore("sources");
      for (const { path, text } of files) sources.add(text, [id, path]);
    };
  }), { project, files });
}

export async function savedProject(page: Page, id: string) {
  return page.evaluate((id) => new Promise<Project | undefined>((resolve, reject) => {
    const request = indexedDB.open("iznan-projects", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const query = db.transaction("projects").objectStore("projects").get(id);
      query.onerror = () => { db.close(); reject(query.error); };
      query.onsuccess = () => { db.close(); resolve(query.result); };
    };
  }), id);
}
