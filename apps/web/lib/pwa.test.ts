import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import Offline from "../app/offline/page";
import config from "../next.config";

const origin = "https://app.test";
test("the offline HTML has both retry links without waiting for scripts or stylesheets", () => {
  const html = renderToStaticMarkup(Offline());
  expect(html).toContain("You are offline.");
  expect(html).toContain("आप ऑफ़लाइन हैं।");
  expect(html).toContain("English");
  expect(html).toContain("हिन्दी");
  expect(html).toContain('lang="hi"');
  expect(html.match(/<a href=""[^>]*>[^<]+<\/a>/g)).toHaveLength(2);
  expect(html.match(/min-height:44px/g)).toHaveLength(2);
});

function worker() {
  const scope = { self: { addEventListener() {} }, importScripts() {}, URL };
  return vm.runInNewContext(readFileSync(join(__dirname, "../public/sw.js"), "utf8") + "\nroute", scope) as
    (request: { url: string; mode: string; method: string; headers: Headers; referrer: string }, origin: string) => string;
}

test("only public GET assets and catalogue navigations enter the runtime cache", () => {
  const route = worker();
  const decide = (path: string, mode = "navigate", method = "GET", headers = {}, referrer = origin + "/") =>
    route({ url: new URL(path, origin).href, mode, method, headers: new Headers(headers), referrer }, origin);
  for (const path of ["/_next/static/a.js", "/fonts/sans.woff2", "/icons/192.png", "/icons/512.png", "/icons/maskable.png"]) {
    expect(decide(path, "cors"), path).toBe("cache");
  }
  for (const path of ["/programmes", "/programmes/bsc-physics?lang=hi"]) expect(decide(path)).toBe("cache");
  for (const path of ["/", "/staff", "/staff/my-day", "/api/health", "/account", "/account/privacy", "/parent/start", "/claim", "/enquire", "/privacy/withdraw",
    "/future", "/staff/file.woff2", "/fonts/doc", "/icons/other.png", "/programmes/a/b", "/programmes?phone=123", "/programmes?_rsc=1", "https://other.test/_next/static/a.js"]) {
    expect(decide(path), path).toBe("network");
    expect(decide(path, "cors", "GET", { RSC: "1" }), path).toBe("network");
  }
  expect(decide("/programmes", "cors")).toBe("network");
  expect(decide("/programmes", "navigate", "POST")).toBe("network");
  expect(decide("/programmes", "navigate", "GET", { RSC: "1" })).toBe("network");
  expect(decide("/_next/static/a.js", "cors", "GET", {}, origin + "/staff/sign-in?error=signed_out")).toBe("network");
});

test("session boundaries clear storage even for form posts and RSC requests", () => {
  const route = worker();
  for (const path of ["/sign-out", "/staff/sign-in?lang=hi", "/sign-in", "/sign-in/verify?_rsc=1"]) {
    expect(route({ url: origin + path, mode: "cors", method: path === "/sign-out" ? "POST" : "GET", headers: new Headers(), referrer: "" }, origin)).toBe("clear");
  }
});

test("only sign-out ends the reminder subscription, before reporting storage cleared", async () => {
  const unsubscribe = vi.fn(async () => true);
  let subscribed = true;
  const pushManager = { getSubscription: async () => subscribed ? { unsubscribe } : null };
  const scope = {
    self: { addEventListener() {}, registration: { pushManager } },
    importScripts() {}, Headers, URL,
    caches: { keys: async () => [] },
    indexedDB: { databases: async () => [] },
    fetch: async (_request: Request, options?: RequestInit) => new Headers(options?.headers).get("x-storage-cleared"),
  };
  const respond = vm.runInNewContext(readFileSync(join(__dirname, "../public/sw.js"), "utf8") + "\nrespond", scope);
  const post = { request: new Request(origin + "/sign-out", { method: "POST" }) };
  expect(await respond(post, "clear")).toBe("1");
  expect(unsubscribe).toHaveBeenCalledOnce();
  await respond({ request: new Request(origin + "/staff/sign-in") }, "clear");
  // A sign-in page is also reached by someone still signed in, or signing in again after the session ran out: reminders stay.
  expect(unsubscribe).toHaveBeenCalledOnce();
  unsubscribe.mockResolvedValueOnce(false);
  expect(await respond(post, "clear")).toBeNull();
  unsubscribe.mockRejectedValueOnce(new Error("push unavailable"));
  expect(await respond(post, "clear")).toBeNull();
  subscribed = false;
  expect(await respond(post, "clear")).toBe("1");
});

test("only offline GET navigations get the retry page, form posts fail for browser resubmission", async () => {
  const offline = new Error("offline");
  const scope = {
    self: { addEventListener() {} }, importScripts() {},
    fetch: async () => { throw offline; },
    caches: { match: async (path: string) => path },
  };
  const respond = vm.runInNewContext(readFileSync(join(__dirname, "../public/sw.js"), "utf8") + "\nrespond", scope);
  const navigate = (method: string) => respond({ request: { mode: "navigate", method } }, "network");
  await expect(navigate("GET")).resolves.toBe("/offline");
  await expect(navigate("POST")).rejects.toBe(offline);
});

test("fonts requested by a sign-in stylesheet cannot recreate runtime storage", async () => {
  const url = origin + "/_next/static/fonts/regular.woff2";
  const request = { url, mode: "cors", method: "GET", headers: new Headers(), referrer: origin + "/_next/static/app.css" };
  const writes: string[] = [];
  const pending: Promise<void>[] = [];
  let path = "/staff/sign-in";
  const scope = {
    self: { addEventListener() {}, clients: { get: async () => ({ url: origin + path }) } },
    URL, importScripts() {},
    fetch: async () => ({ url, status: 200, headers: new Headers(), clone: () => ({}) }),
    caches: { open: async () => ({ put: (key: string) => writes.push(key) }) },
  };
  const respond = vm.runInNewContext(readFileSync(join(__dirname, "../public/sw.js"), "utf8") + "\nrespond", scope);
  const event = { request, clientId: "1", waitUntil: (p: Promise<void>) => pending.push(p) };
  await respond(event, "cache");
  await Promise.all(pending);
  expect(writes).toEqual([]);
  path = "/staff";
  await respond(event, "cache");
  await Promise.all(pending);
  expect(writes).toEqual([url]);
});

test("signed-in and API paths have private no-store headers including nested routes", async () => {
  const rules = await config.headers!();
  for (const path of ["/staff", "/staff/leads/123", "/account", "/account/privacy", "/sign-out", "/api/health", "/api/v1/anything"]) {
    const headers = rules.filter((rule) => new RegExp("^" + rule.source + "$").test(path)).flatMap((rule) => rule.headers);
    expect(headers, path).toContainEqual({ key: "Cache-Control", value: "no-store, private" });
  }
});

test("standalone manifest has the app shortcuts and a maskable icon", async () => {
  const manifest = (await import("../app/manifest")).default();
  expect(manifest.display).toBe("standalone");
  expect(manifest.shortcuts?.map((s) => s.url)).toEqual(["/staff/my-day", "/staff/leads", "/staff/inbox", "/account"]);
  expect(manifest.icons?.map((i) => [i.sizes, i.purpose])).toEqual([["192x192", "any"], ["512x512", "any"], ["512x512", "maskable"]]);
  const { GET } = await import("../app/icons/[file]/route");
  for (const icon of manifest.icons ?? []) {
    const response = await GET(new Request(origin + icon.src));
    expect(response.headers.get("content-type")).toContain("image/png");
    const image = Buffer.from(await response.arrayBuffer());
    expect(image.readUInt32BE(16) + "x" + image.readUInt32BE(20)).toBe(icon.sizes);
  }
  expect((await GET(new Request(origin + "/icons/other.png"))).status).toBe(404);
});
