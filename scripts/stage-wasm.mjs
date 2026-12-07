import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export function stageWasm(root) {
  const grammarDirectory = join(root, "vendor/understand-anything/grammars");
  const files = [
    join(root, "node_modules/web-tree-sitter/web-tree-sitter.wasm"),
    ...readdirSync(grammarDirectory).filter((name) => name.endsWith(".wasm")).sort()
      .map((name) => join(grammarDirectory, name)),
  ];
  const version = createHash("sha256");
  const assets = files.map((file) => {
    const name = basename(file);
    const bytes = readFileSync(file);
    version.update(name).update("\0").update(bytes).update("\0");
    return { name, bytes };
  });
  const fingerprint = version.digest("hex").slice(0, 20);
  const assetDirectory = join(realpathSync(root), "public", "wasm");
  mkdirSync(assetDirectory, { recursive: true });
  if (realpathSync(assetDirectory) !== assetDirectory) throw new Error("WASM output must be inside public/wasm.");
  for (const entry of readdirSync(assetDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{20}$/u.test(entry.name) || entry.name === fingerprint) continue;
    const old = join(assetDirectory, entry.name);
    if (realpathSync(old) === old) rmSync(old, { recursive: true });
  }
  const output = join(assetDirectory, fingerprint);
  mkdirSync(output, { recursive: true });
  if (realpathSync(output) !== output) throw new Error("WASM output must be inside its version directory.");
  for (const { name, bytes } of assets) writeFileSync(join(output, name), bytes);
  return fingerprint;
}
