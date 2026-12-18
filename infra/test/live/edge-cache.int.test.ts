import { expect, it } from "vitest";
import { liveSuite } from "./gate";

// Roadmap R1-M1 acceptance: /api/* and signed-in HTML return Cache-Control: no-store, private and a
// CloudFront miss; /_next/static/* is cached. Needs the deployed staging stack: set EDGE_BASE_URL to its
// CloudFront URL. SKIPPED until AWS access exists. Not proven by anything else in this repo.
liveSuite("edge cache on the deployed staging stack", "aws", () => {
  const base = process.env.EDGE_BASE_URL ?? "";
  const get = (path: string, headers: Record<string, string> = {}) => fetch(new URL(path, base), { headers, redirect: "manual" });
  const cloudfront = (r: Response) => r.headers.get("x-cache") ?? "";

  it("has a CloudFront URL to test", () => expect(base).toMatch(/^https:\/\//));

  it("/api/health is no-store, private and a CloudFront miss every time", async () => {
    for (let i = 0; i < 2; i++) {
      const r = await get("/api/health");
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-store, private");
      expect(cloudfront(r)).toMatch(/^Miss from cloudfront/i);
    }
  });

  it("the home page HTML is no-store, private and never served from the edge cache", async () => {
    for (let i = 0; i < 2; i++) {
      const r = await get("/");
      expect(r.headers.get("cache-control")).toBe("no-store, private");
      expect(cloudfront(r)).not.toMatch(/^Hit from cloudfront/i);
    }
  });

  it("a /_next/static asset is cached: the second request is a hit", async () => {
    const html = await (await get("/")).text();
    const asset = /\/_next\/static\/[^"')\s]+\.(?:js|css)/.exec(html)?.[0];
    expect(asset, "no /_next/static asset found on the home page").toBeDefined();
    await get(asset as string);
    const second = await get(asset as string);
    expect(cloudfront(second)).toMatch(/^Hit from cloudfront/i);
    expect(second.headers.get("cache-control") ?? "").toMatch(/max-age=\d{6,}/);
  });

  // Needs the sign-in flow from a later milestone. Give a staging session cookie in EDGE_SIGNED_IN_COOKIE to run it.
  it.skipIf(!process.env.EDGE_SIGNED_IN_COOKIE)("signed-in HTML is no-store, private and a CloudFront miss", async () => {
    const r = await get("/", { cookie: process.env.EDGE_SIGNED_IN_COOKIE as string });
    expect(r.headers.get("cache-control")).toBe("no-store, private");
    expect(cloudfront(r)).toMatch(/^Miss from cloudfront/i);
  });
});
