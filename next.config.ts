import type { NextConfig } from "next";

const immutableYear = "public, max-age=31536000, immutable";
const dayWithRevalidate = "public, max-age=86400, stale-while-revalidate=604800";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Header rules run before the filesystem, so they reach public/ assets;
  // explicit Content-Type keeps sql.js wasm streaming-compile working.
  async headers() {
    return [
      {
        source: "/sql-wasm.wasm",
        headers: [
          { key: "Content-Type", value: "application/wasm" },
          { key: "Cache-Control", value: immutableYear },
        ],
      },
      {
        source: "/samples/:path*",
        headers: [
          { key: "Content-Type", value: "application/vnd.sqlite3" },
          { key: "Cache-Control", value: dayWithRevalidate },
        ],
      },
    ];
  },
};

export default nextConfig;
