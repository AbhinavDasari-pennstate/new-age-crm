import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // The ECS image runs the standalone server. The tracing root is the repo root
  // so the standalone output includes the workspace packages.
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../.."),
  transpilePackages: ["@newage/core"],
  poweredByHeader: false,
};

export default config;
