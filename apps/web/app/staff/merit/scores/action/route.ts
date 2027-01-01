import { ApiError } from "@newage/core/auth";
import { fromPgBytea } from "@newage/core/crypto";
import { importScores, SCORE_LIMITS, type ScoreCandidate } from "@newage/core/merit";
import type { NextRequest, NextResponse } from "next/server";
import { otpConfig } from "../../../../../lib/config";
import { contactCrypto } from "../../../../../lib/leads-crypto";
import { serviceCall } from "../../../../../lib/privacy-server";
import { aalOf } from "../../../../../lib/session-server";
import { raisedCode, staffPost } from "../../../../../lib/staff-route";

// The entrance score file (blueprint section 8 R2). It is read in memory and never stored. Its checksum is checked before anything
// of it is read (packages/core/src/merit). A refusal comes back as a code, with the choices that were made and no typed words.
const HOME = "/staff/merit/scores";

/** The database would not give the candidates: its code goes back to the page. */
class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(
    req,
    async (c) => {
      const intake = c.uuid("intake");
      const programmes = c.uuids("programme");
      const label = c.get("label");
      const file = c.form.get("file");
      const checksum = c.get("checksum");
      const typed = checksum.replace(/\s+/g, "");
      // A checksum is put back only when it is one: anything else typed there is free text.
      const keep = { intake: intake ?? "", programmes: programmes.join(","), sum: /^[0-9a-f]{64}$/i.test(typed) ? typed : "" };
      const refused = (error: string) => c.go(HOME, { error, keep });

      if (!intake) return refused("bad_input");
      if (programmes.length === 0) return refused("no_programme");
      if (!label || label.length > 80) return refused("no_label");
      if (!(file instanceof File) || file.size === 0) return refused("no_file");
      if (!typed) return refused("checksum_missing");
      if (!keep.sum) return refused("checksum_bad");
      // The service key saves the scores, so the second factor is checked here, as for the other service calls.
      if (aalOf(c.session) !== "aal2") return refused("mfa_required");

      try {
        const result = await importScores(
          {
            actor: c.session.sub, intakeId: intake, programmeIds: programmes, label, checksum,
            bytes: new Uint8Array(await file.arrayBuffer()), numberHeading: c.get("number_heading"), scoreHeading: c.get("score_heading"),
          },
          {
            candidates: async () => {
              const r = await c.call<{ granted: boolean; code: string; candidates: ScoreCandidate[] }>("score_candidates", { p_intake_id: intake, p_programme_ids: programmes });
              if (!r.granted) throw new Refused(r.code);
              return r.candidates;
            },
            open: async (candidate) => {
              const { env } = await contactCrypto();
              try {
                return await env.decrypt(fromPgBytea(candidate.roll_enc as string), { field: "application.test_roll_number", subjectId: candidate.lead_id });
              } catch {
                return null;
              }
            },
            save: (args) => serviceCall(otpConfig(), "svc_import_scores", args),
          },
        );
        return result.status === "imported" ? c.go(HOME, { done: "imported", keep: { intake, import: result.import_id ?? "" } }) : refused(result.status);
      } catch (e) {
        if (e instanceof Refused) return refused(e.code);
        if (e instanceof ApiError) return refused(raisedCode(e));
        throw e;
      }
    },
    // Over the file's own limit with room to spare, so a file a little too large is answered in words.
    { maxBytes: SCORE_LIMITS.maxBytes * 2 },
  );
}
