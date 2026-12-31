import { ApiError } from "@newage/core/auth";
import { describe, expect, it } from "vitest";
import { parseUserAction, userActionErrorCode } from "./user-actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const UUID = "11111111-1111-4111-8111-111111111111";

describe("parseUserAction", () => {
  it("maps each form to one api function", () => {
    expect(parseUserAction(form({ action: "invite", email: " a@b.in ", name: "A", role: "CNS" }))).toEqual({ fn: "invite_staff", args: { p_email: "a@b.in", p_name: "A", p_role_code: "CNS" } });
    expect(parseUserAction(form({ action: "grant", staff_user_id: UUID, role: "TL" }))).toEqual({ fn: "grant_membership", args: { p_staff_user_id: UUID, p_role_code: "TL" } });
    expect(parseUserAction(form({ action: "approve", grant_id: UUID }))).toEqual({ fn: "decide_membership_grant", args: { p_grant_id: UUID, p_approve: true } });
    expect(parseUserAction(form({ action: "reject", grant_id: UUID }))).toEqual({ fn: "decide_membership_grant", args: { p_grant_id: UUID, p_approve: false } });
    expect(parseUserAction(form({ action: "revoke", membership_id: UUID }))).toEqual({ fn: "revoke_membership", args: { p_membership_id: UUID } });
    expect(parseUserAction(form({ action: "offboard", staff_user_id: UUID }))).toEqual({ fn: "offboard_staff", args: { p_staff_user_id: UUID } });
  });
  it("sends the chosen programmes for the two scrutiny roles only, and refuses none for them", () => {
    const P = "33333333-3333-4333-8333-000000000001";
    const many = (role: string, ids: string[], action = "invite") => {
      const f = form({ action, email: "a@b.in", name: "A", role, staff_user_id: UUID });
      for (const id of ids) f.append("programme", id);
      return parseUserAction(f);
    };
    expect(many("SCR", [P, UUID])).toEqual({ fn: "invite_staff", args: { p_email: "a@b.in", p_name: "A", p_role_code: "SCR", p_programme_ids: [P, UUID] } });
    expect(many("MOF", [P], "grant")).toEqual({ fn: "grant_membership", args: { p_staff_user_id: UUID, p_role_code: "MOF", p_programme_ids: [P] } });
    expect(many("SCR", [])).toEqual({ error: "programmes" });
    expect(many("MOF", ["1; drop table"], "grant")).toEqual({ error: "programmes" });
    // Ticked boxes that another role does not use are not sent: they would narrow what that role sees.
    expect(many("CNS", [P])).toEqual({ fn: "invite_staff", args: { p_email: "a@b.in", p_name: "A", p_role_code: "CNS" } });
  });
  it("refuses an unknown action, a bad id and a role that is not a role code", () => {
    expect(parseUserAction(form({ action: "delete_everything" }))).toEqual({ error: "Unknown action." });
    expect(parseUserAction(form({ action: "offboard", staff_user_id: "1; drop table" }))).toHaveProperty("error");
    expect(parseUserAction(form({ action: "invite", email: "a@b.in", role: "cns" }))).toHaveProperty("error");
    expect(parseUserAction(form({ action: "invite", email: "", role: "CNS" }))).toHaveProperty("error");
    expect(parseUserAction(form({}))).toEqual({ error: "Unknown action." });
  });
});

describe("userActionErrorCode", () => {
  it("turns database refusals into codes the page has sentences for", () => {
    const code = (message: string, c: string) => userActionErrorCode(new ApiError(message, 400, c));
    expect(code("no one changes their own access", "42501")).toBe("self");
    expect(code("new row violates row-level security policy", "42501")).toBe("forbidden");
    expect(code("domain_not_allowed", "22023")).toBe("domain");
    expect(code("unknown role", "22023")).toBe("role");
    expect(code("unknown staff member", "22023")).toBe("staff");
    expect(code("already decided", "22023")).toBe("decided");
    expect(code("expired", "22023")).toBe("expired");
    expect(code("programmes required", "22023")).toBe("programmes");
    expect(code("something new", "22023")).toBe("bad_input");
    expect(code("dup", "23505")).toBe("duplicate");
    expect(code("check", "23514")).toBe("check");
    expect(code("x", "XX000")).toBe("failed");
    expect(userActionErrorCode(new Error("boom"))).toBe("failed");
  });
});
