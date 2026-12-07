import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);

function unusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") { server.close(); reject(new Error("No loopback port")); return; }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

export async function start(dir: string, processes: ChildProcess[], cwd = process.cwd()) {
  const port = await unusedPort();
  const child = spawn(process.execPath, ["scripts/start-local.mjs"], {
    cwd,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_ENV: "production", AUDIT_DATA_DIR: dir, AUDIT_PORT: String(port) },
  });
  processes.push(child);
  let stdout = "";
  let output = "";
  child.stdout.on("data", (chunk) => { stdout += String(chunk); output += String(chunk); });
  child.stderr.on("data", (chunk) => { output += String(chunk); });
  child.once("error", (error) => { output += `\n${error.message}`; });
  const exited = new Promise<number | null>((resolve) => child.once("close", resolve));
  return { child, exited, base: "http://127.0.0.1:" + port, diagnostics: () => output, ready: () => /\bReady in\b/u.test(stdout) };
}

export async function launch(dir: string, processes: ChildProcess[], cwd?: string) {
  const server = await start(dir, processes, cwd);
  for (let attempt = 0; attempt < 240; attempt++) {
    if (server.child.exitCode !== null || !server.child.pid) break;
    if (server.ready()) {
      const response = await fetch(server.base, { signal: AbortSignal.timeout(1000) }).catch(() => null);
      await response?.body?.cancel();
      if (response?.ok && server.child.exitCode === null) return server;
    }
    await wait(50);
  }
  throw new Error("Собранный сайт не запустился.\n" + server.diagnostics());
}

export async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const end = new Promise<void>((resolve) => child.once("close", () => resolve()));
  if (process.platform === "win32") await exec("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"]);
  else child.kill("SIGTERM");
  await end;
}
