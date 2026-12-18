import { describe, expect, it } from "vitest";
import config from "../../../next.config";
import { GET } from "./route";

describe("/api/health", () => {
  it("answers 200 for the load balancer and is never cached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });
});

describe("cache headers in next.config", () => {
  type Rule = { source: string; headers: { key: string; value: string }[] };
  const rules = async () => (await (config.headers as () => Promise<Rule[]>)()) as Rule[];

  it("marks everything except static assets no-store, private, so HTML and /api are never kept at the edge", async () => {
    const [rule] = await rules();
    expect(rule?.headers).toEqual([{ key: "Cache-Control", value: "no-store, private" }]);
    const re = new RegExp(`^${(rule as Rule).source}$`);
    for (const path of ["/", "/api/v1/leads", "/api/health", "/inbox", "/apply/start"]) expect(re.test(path), path).toBe(true);
    for (const path of ["/_next/static/chunks/a.js", "/icons/a.png", "/images/a.png", "/fonts/a.woff2"]) expect(re.test(path), path).toBe(false);
  });
});
