import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ID } from "@newage/core/rbac";
import { clock, open, PDF, scan, store, upload } from "./support/documents";
import { userToken } from "./support/stack";

// Roadmap R2-M4: a released file is opened through a link that lives 60 seconds, handed only to someone the row rules let
// see it. Through PostgREST, on the matrix fixture, in the postgrest-flows CI job; the store's clock is moved, not waited for.
const marksheet = readFileSync(new URL("../../../packages/core/src/documents/fixtures/chromium-marksheet.pdf", import.meta.url));

describe("the link to a released file", () => {
  it("works at 59 seconds, is refused at 61 and when changed, and another holder is never given one", async () => {
    const doc = await upload("class_12", marksheet);
    await scan();
    const granted = (await open(doc.id)) as { granted: boolean; key: string; content_type: string };
    expect(granted).toEqual({ granted: true, key: `documents/${doc.uuid}`, content_type: PDF });
    const link = await store.readLink(granted.key, granted.content_type);

    clock.ahead = 59_000;
    const served = await store.serve(link);
    expect(served).toMatchObject({ status: 200, contentType: PDF });
    expect(served.status === 200 && Buffer.from(served.bytes).equals(marksheet)).toBe(true);
    clock.ahead = 61_000;
    expect(await store.serve(link)).toEqual({ status: 403 });
    clock.ahead = 0;
    expect(await store.serve(link.replace(/expires=(\d+)/, (_m, at: string) => `expires=${Number(at) + 60_000}`))).toEqual({ status: 403 });

    // A guardian of another profile in the same college.
    expect(await open(doc.id, userToken(ID.holder.GRD))).toEqual({ granted: false, code: "no_access" });
  });
});
