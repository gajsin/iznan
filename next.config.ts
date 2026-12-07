import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
      { source: "/wasm/:version/:asset", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
  webpack(config, { isServer }) {
    // Resolve the shared TypeScript modules that use ESM .js specifiers.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".js", ".ts", ".tsx"],
    };
    if (!isServer) {
      // Tree-sitter's Emscripten loader imports these only in Node.js.
      config.resolve.fallback = { ...config.resolve.fallback, "fs/promises": false, module: false };
    }
    return config;
  },
};

export default config;
