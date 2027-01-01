import { describe, expect, it } from "vitest";
import { addQuery, replaceCookie, safePath, sameOrigin, withQuery } from "./http";

const h = (o: Record<string, string>) => new Headers(o);

describe("sameOrigin", () => {
  it("accepts the site's own origin and a navigation with no origin from the site itself", () => {
    expect(sameOrigin(h({ origin: "https://app.example" }), "https://app.example")).toBe(true);
    expect(sameOrigin(h({ "sec-fetch-site": "same-origin" }), "https://app.example")).toBe(true);
  });
  it("refuses another origin, a cross-site post and a post that says nothing", () => {
    expect(sameOrigin(h({ origin: "https://evil.example" }), "https://app.example")).toBe(false);
    expect(sameOrigin(h({ origin: "https://app.example.evil.test" }), "https://app.example")).toBe(false);
    expect(sameOrigin(h({ "sec-fetch-site": "cross-site" }), "https://app.example")).toBe(false);
    expect(sameOrigin(h({}), "https://app.example")).toBe(false);
  });
});

describe("replaceCookie", () => {
  it("replaces, adds and removes one cookie without touching the others", () => {
    expect(replaceCookie("a=1; na_session=old; b=2", "na_session", "new")).toBe("a=1; b=2; na_session=new");
    expect(replaceCookie(null, "na_session", "new")).toBe("na_session=new");
    expect(replaceCookie("a=1; na_session=old", "na_session", null)).toBe("a=1");
    expect(replaceCookie("na_session_other=1", "na_session", "x")).toBe("na_session_other=1; na_session=x");
  });
});

describe("safePath", () => {
  it("keeps a path on this site and drops anything else", () => {
    expect(safePath("/staff/users", "/")).toBe("/staff/users");
    for (const bad of ["//evil.test", "https://evil.test", "/\\evil", "javascript:1", "", null, undefined]) expect(safePath(bad, "/x")).toBe("/x");
  });
});

describe("withQuery", () => {
  it("writes what is set, leaves out what is empty, and writes the language only when it is not English", () => {
    expect(withQuery("/sign-in", { error: "locked", wait: 30, lang: "hi", by: "email" })).toBe("/sign-in?error=locked&wait=30&lang=hi&by=email");
    expect(withQuery("/sign-in", { error: undefined, wait: undefined, lang: "en", by: "" })).toBe("/sign-in");
    expect(withQuery("/x", { error: "a b&c" })).toBe("/x?error=a+b%26c");
  });
});

describe("addQuery", () => {
  it("sets values on a path, keeping what is there and the place on the page it names", () => {
    expect(addQuery("/staff/x?a=1", { done: "ok", error: undefined })).toBe("/staff/x?a=1&done=ok");
    expect(addQuery("/staff/x#rules", { error: "changed" })).toBe("/staff/x?error=changed#rules");
  });
});
