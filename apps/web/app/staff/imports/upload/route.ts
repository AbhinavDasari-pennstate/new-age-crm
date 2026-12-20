import { containsAadhaar } from "@newage/core/aadhaar";
import { ApiError } from "@newage/core/auth";
import { IMPORT_LIMITS, uploadSource } from "@newage/core/imports";
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { ConfigError } from "../../../../lib/config";
import { importStore } from "../../../../lib/import-store";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

const HOME = "/staff/imports";
const BASES = ["none", "column", "signed"];

// A sheet comes in. The run is opened first, so a person who may not import never gets a file stored; the file is counted as it
// arrives and refused above the limit. Nothing about the sheet's contents is read for anything but the check of its shape.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(
    req,
    async (c) => {
      const file = c.form.get("file");
      const typed = c.get("source");
      const source = typed.slice(0, 80);
      const basis = c.get("basis");
      if (!(file instanceof File) || file.size === 0) return c.go(HOME, { error: "no_file" });
      if (!source) return c.go(HOME, { error: "no_source" });
      if (containsAadhaar(typed) || containsAadhaar(source)) return c.go(HOME, { error: "has_aadhaar" });
      if (!BASES.includes(basis)) return c.go(HOME, { error: "bad_input" });
      let store;
      try {
        store = importStore();
      } catch (e) {
        if (e instanceof ConfigError) return c.go(HOME, { error: "store" });
        throw e;
      }
      const id = randomUUID();
      try {
        const started = await c.call<{ started: boolean; code?: string }>("import_start", { p_id: id, p_source: source, p_consent_basis: basis });
        if (!started.started) return c.go(HOME, { error: started.code ?? "failed" });
        const up = await uploadSource(store, id, new Uint8Array(await file.arrayBuffer()));
        if ("error" in up) {
          await c.call("import_cancel", { p_id: id });
          return c.go(HOME, { error: up.error });
        }
        return c.go(`${HOME}?run=${id}`, { done: "import_uploaded" });
      } catch (e) {
        if (e instanceof ApiError) return c.go(HOME, { error: raisedCode(e) });
        throw e;
      }
    },
    { maxBytes: IMPORT_LIMITS.maxBytes + 64 * 1024 },
  );
}
