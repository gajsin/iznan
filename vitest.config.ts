import { defineConfig } from "vitest/config";

const modeTests: Record<string, string> = {
  http: "tests/http.test.ts",
  ui: "tests/design-system-ui.test.ts",
};

export default defineConfig(({ mode }) => ({
  test: {
    environment: "node",
    include: modeTests[mode] ? [modeTests[mode]] : ["tests/**/*.test.ts"],
    exclude: modeTests[mode] ? [] : [...Object.values(modeTests), "node_modules/**"],
  },
}));
