import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launch, stop } from "./fixtures/local-server.js";

async function withBuiltApp(run: (base: string, dataDirectory: string) => Promise<void>) {
  const temp = mkdtempDisposableSync(join(tmpdir(), "iznan-http-"));
  const dataDirectory = join(temp.path, "data");
  const processes: ChildProcess[] = [];
  try {
    const { base } = await launch(dataDirectory, processes);
    await run(base, dataDirectory);
  } finally {
    try { await Promise.all(processes.map(stop)); }
    finally { temp.remove(); }
  }
}

it("отдаёт браузерное приложение и оболочки проектов без серверной базы", () => withBuiltApp(async (base, dataDirectory) => {
  const routes = ["/", "/design-system", "/projects", "/projects/d6bff82e-820e-476d-83ff-acd122970745"];
  for (const route of routes) {
    const response = await fetch(base + route);
    expect(response.status, route).toBe(200);
    expect(response.headers.get("x-frame-options"), route).toBe("DENY");
    expect(response.headers.get("content-type"), route).toContain("text/html");
    expect(await response.text()).toContain('data-theme="light"');
  }
  expect(existsSync(dataDirectory)).toBe(false);
}), 30_000);

it("отклоняет HTTP-загрузку и чтение данных проекта", () => withBuiltApp(async (base, dataDirectory) => {
  const project = "/api/projects/d6bff82e-820e-476d-83ff-acd122970745";
  const requests: [string, RequestInit?][] = [
    ["/api/projects"],
    ["/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: new Uint8Array(readFileSync("tests/fixtures/valid.zip")),
    }],
    [project],
    [project, { method: "DELETE" }],
    [project + "/export?format=md"],
    [project + "/evidence/source:test"],
  ];
  for (const [path, init] of requests) {
    const response = await fetch(base + path, init);
    expect(response.status, (init?.method ?? "GET") + " " + path).toBe(404);
    await response.body?.cancel();
  }
  expect(existsSync(dataDirectory)).toBe(false);
}), 30_000);
