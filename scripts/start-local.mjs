import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { stageWasm } from "./stage-wasm.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const next = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const command = process.argv[2] ?? "start";
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
let args;

if (command === "build") {
  env.NEXT_PUBLIC_IZNAN_WASM_VERSION = stageWasm(root);
  args = ["build", "--webpack"];
} else if (command === "start") {
  const port = env.AUDIT_PORT ?? "3210";
  if (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535) {
    console.error("AUDIT_PORT должен быть TCP-портом от 1 до 65535.");
    process.exit(1);
  }
  env.AUDIT_PORT = port;
  args = ["start", "--hostname", "127.0.0.1", "--port", port];
} else {
  console.error("Поддерживаемые команды: build, start.");
  process.exit(1);
}

const child = spawn(process.execPath, [next, ...args], { cwd: root, env, stdio: "inherit" });
// The terminal delivers Ctrl+C to both processes. Next owns shutdown.
process.on("SIGINT", () => {});
process.once("SIGTERM", () => child.kill("SIGTERM"));
child.once("error", () => {
  console.error("Не удалось запустить Next.js.");
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
});
