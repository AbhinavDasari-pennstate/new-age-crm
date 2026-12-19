import { describe, expect, it } from "vitest";
import { sealNote } from "@newage/core/leads";
import { openExport, type RawExport } from "@newage/core/privacy";
import { auditRows, createEnquiry, crypto, DIR, DPO, holderToken, rpc, staffToken, svc } from "./privacy-support";

// R1-M12 acceptance: the access export holds the profile's P2 data and nothing from another person's profile. It is opened (the notes
// decrypted under the profile's own id) by the same code the web server uses. Every export, and every refused one, is in the audit log.
// The sibling case that needs one parent linked to two children (R1-M7's parent link) is proven in the database test
// privacy_requests.test.sql; here the boundary is walked over HTTP for two unrelated profiles in the same college.
type Exported = { granted: boolean; code: string; data?: RawExport };
const asHolder = (userId: string) => holderToken(userId);

describe("the access export", () => {
  it("holds the person's own data, notes opened, and nothing from another profile", async () => {
    const { env } = await crypto();
    const x = await createEnquiry({ firstName: "ExportMine", purposes: ["counselling_contact", "marketing_email"] });
    const y = await createEnquiry({ firstName: "ExportOther" });
    const noteX = "Asked about hostel fees for ExportMine";
    const noteY = "Call back ExportOther on Monday";
    for (const [e, text] of [[x, noteX], [y, noteY]] as const) {
      const logged = await rpc<{ logged: boolean }>(staffToken(DIR), "log_interaction", { p_lead_id: e.leadId, p_kind: "note", p_direction: "outbound", p_outcome: null, p_duration_seconds: null, p_body_enc: await sealNote(env, e.leadId, text) });
      expect(logged.json.logged).toBe(true);
    }
    const before = (await auditRows("privileged_read")).filter((r) => r.detail.kind === "access_export").length;
    const got = await rpc<Exported>(asHolder(x.userId), "privacy_export", { p_lead_id: x.leadId });
    expect(got.status).toBe(200);
    expect(got.json).toMatchObject({ granted: true, code: "ok" });
    const opened = await openExport(env, got.json.data as RawExport);
    expect(opened.enquiry_ref).toBe(x.enquiryRef);
    expect(opened.profiles).toHaveLength(1);
    expect(opened.profiles[0]).toMatchObject({ first_name: "ExportMine", enquiry_ref: x.enquiryRef });
    expect(opened.timeline.map((l) => l.note)).toContain(noteX);
    expect(opened.consents.map((c) => c.purpose).sort()).toEqual(["counselling_contact", "marketing_email"]);
    const text = JSON.stringify(opened);
    for (const other of ["ExportOther", y.enquiryRef, noteY, y.phone, x.phone]) expect(text, `the file must not hold ${other}`).not.toContain(other);
    expect(text).not.toContain(x.leadId);
    // One privileged_read row for the export, with no values in it.
    const after = (await auditRows("privileged_read")).filter((r) => r.detail.kind === "access_export");
    expect(after.length).toBe(before + 1);
    expect(JSON.stringify(after[0])).not.toContain("ExportMine");
  });

  it("refuses a holder asking for a profile that is not theirs, and logs it", async () => {
    const x = await createEnquiry({ firstName: "ExportRefuseX" });
    const y = await createEnquiry({ firstName: "ExportRefuseY" });
    const before = (await auditRows("access_denied")).filter((r) => r.detail.kind === "privacy_export").length;
    const got = await rpc<Exported>(asHolder(x.userId), "privacy_export", { p_lead_id: y.leadId });
    expect(got.json).toMatchObject({ granted: false });
    expect(got.json.data).toBeUndefined();
    expect((await auditRows("access_denied")).filter((r) => r.detail.kind === "privacy_export").length).toBe(before + 1);
  });

  it("gives the DPO an export only for a profile they hold an open access request for, and with a second factor", async () => {
    const x = await createEnquiry({ firstName: "ExportDpo" });
    const none = await rpc<Exported>(staffToken(DPO), "privacy_export", { p_lead_id: x.leadId });
    expect(none.json).toMatchObject({ granted: false });
    const made = await svc<{ created: boolean; request_id: string }>("svc_create_privacy_request", { p_actor: DPO, p_lead_id: x.leadId, p_kind: "access" });
    expect(made.json.created).toBe(true);
    const weak = await rpc<Exported>(staffToken(DPO, "aal1"), "privacy_export", { p_lead_id: x.leadId, p_request_id: made.json.request_id });
    expect(weak.json).toMatchObject({ granted: false });
    const ok = await rpc<Exported>(staffToken(DPO), "privacy_export", { p_lead_id: x.leadId, p_request_id: made.json.request_id });
    expect(ok.json).toMatchObject({ granted: true });
    expect((ok.json.data as RawExport).enquiry_ref).toBe(x.enquiryRef);
  });
});
