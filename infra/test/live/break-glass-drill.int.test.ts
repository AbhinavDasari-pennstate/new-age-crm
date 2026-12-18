import { expect, it } from "vitest";
import { aws } from "../../src/live/aws-cli";
import { judgeDrill } from "../../src/live/break-glass-drill";
import { gatherDrillEvidence } from "../../src/live/break-glass-evidence";
import { liveSuite } from "./gate";

// Roadmap R1-M1: the break-glass drill. A person runs infra/runbooks/break-glass.md with a second
// person, then points this at the evidence: DRILL_TICKET (BG-...), TRAIL_LOG_GROUP, PGAUDIT_LOG_GROUP.
// SKIPPED until AWS access, the sealed account and the Postgres log drain (R1-M2) exist.
liveSuite("break-glass drill evidence", "aws", () => {
  const ticket = process.env.DRILL_TICKET ?? "";
  const trailLogGroup = process.env.TRAIL_LOG_GROUP ?? "";
  const pgauditLogGroup = process.env.PGAUDIT_LOG_GROUP ?? "";

  it("is given the drill's ticket and log groups", () => {
    expect({ ticket, trailLogGroup, pgauditLogGroup }).toEqual({ ticket: expect.stringMatching(/^BG-/), trailLogGroup: expect.any(String), pgauditLogGroup: expect.any(String) });
    expect(trailLogGroup).not.toBe("");
    expect(pgauditLogGroup).not.toBe("");
  });

  it("shows two people, a written reason, 10 minutes, a break-glass log entry, a CloudTrail event and pgaudit lines", () => {
    const evidence = gatherDrillEvidence(aws, { ticket, breakGlassLogGroup: "/newage/break-glass", trailLogGroup, pgauditLogGroup });
    const verdict = judgeDrill(evidence);
    expect(verdict.problems).toEqual([]);
  });
});
