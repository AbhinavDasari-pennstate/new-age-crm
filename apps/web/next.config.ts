import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // The ECS image runs the standalone server. The tracing root is the repo root
  // so the standalone output includes the workspace packages.
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../.."),
  transpilePackages: ["@newage/core"],
  poweredByHeader: false,
  // CloudFront caches only /_next/static and the public asset folders. Everything else, HTML and
  // /api included, carries no-store so no cache keeps one user's page for another.
  async headers() {
    return [{ source: "/((?!_next/static/|icons/|images/|fonts/).*)", headers: [{ key: "Cache-Control", value: "no-store, private" }] }];
  },
};

export default config;
