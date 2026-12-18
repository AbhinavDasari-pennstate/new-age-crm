import { describe, expect, it } from "vitest";
import { parseYaml } from "./yaml";

describe("parseYaml", () => {
  it("reads nested maps, scalars and comments", () => {
    const doc = parseYaml(["# header", "version: 1", "name: New Age # trailing", "on: true", "off: false", "nothing: null", "tree:", "  a: x", "  b:", "    c: 2"].join("\n"));
    expect(doc).toEqual({ version: 1, name: "New Age", on: true, off: false, nothing: null, tree: { a: "x", b: { c: 2 } } });
  });

  it("reads lists of scalars and lists of maps", () => {
    const doc = parseYaml(["roles:", "  - code: DIR", "    name: Director of Admissions", "  - code: LDR", "    name: Leadership viewer", "tags:", "  - a", "  - 'b c'", '  - "d: e"'].join("\n"));
    expect(doc).toEqual({
      roles: [
        { code: "DIR", name: "Director of Admissions" },
        { code: "LDR", name: "Leadership viewer" },
      ],
      tags: ["a", "b c", "d: e"],
    });
  });

  it("keeps colons that are not followed by a space inside plain scalars", () => {
    expect(parseYaml("rule: perm:lead.read or self:id + mfa")).toEqual({ rule: "perm:lead.read or self:id + mfa" });
  });

  it("reads empty flow collections and flat flow lists", () => {
    expect(parseYaml("a: {}\nb: []\nc: [x, 'y z', 3]")).toEqual({ a: {}, b: [], c: ["x", "y z", 3] });
  });

  it("keeps non-ASCII qualifiers and quoted hashes", () => {
    expect(parseYaml("A: Q°\nB: 'x # y'\nC: S†")).toEqual({ A: "Q°", B: "x # y", C: "S†" });
  });

  it("rejects duplicate keys", () => {
    expect(() => parseYaml("a: 1\na: 2")).toThrow(/line 2: duplicate key a/);
  });

  it("rejects tabs", () => {
    expect(() => parseYaml("a:\n\tb: 1")).toThrow(/line 2: tabs/);
  });

  it("rejects a line indented under a scalar", () => {
    expect(() => parseYaml("a: 1\n  b: 2")).toThrow(/line 2/);
  });

  it("rejects inconsistent indentation", () => {
    expect(() => parseYaml("a:\n    b: 1\n  c: 2")).toThrow(/line 3/);
  });

  it("rejects anchors, aliases and block scalars it does not support", () => {
    expect(() => parseYaml("a: &x 1")).toThrow(/anchor/);
    expect(() => parseYaml("a: *x")).toThrow(/alias/);
    expect(() => parseYaml("a: |\n  text")).toThrow(/block scalar/);
  });

  it("rejects an unterminated quote", () => {
    expect(() => parseYaml("a: 'oops")).toThrow(/line 1: unterminated/);
  });

  it("returns an empty map for an empty document", () => {
    expect(parseYaml("# nothing\n")).toEqual({});
  });
});
