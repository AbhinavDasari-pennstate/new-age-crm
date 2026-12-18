// Runs the standalone server that ships in the image. Next leaves static assets
// out of the standalone folder, so copy them in first, as the Dockerfile will.
import { cpSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(web, ".next", "standalone", "apps", "web");

if (!existsSync(join(out, "server.js"))) {
  console.error("No standalone build found. Run: pnpm --filter @newage/web build");
  process.exit(1);
}
cpSync(join(web, ".next", "static"), join(out, ".next", "static"), { recursive: true });
if (existsSync(join(web, "public"))) cpSync(join(web, "public"), join(out, "public"), { recursive: true });

process.env.PORT ??= "3100";
process.env.HOSTNAME ??= "127.0.0.1";
await import(pathToFileURL(join(out, "server.js")).href);
