import { ApiError } from "@newage/core/auth";

// What the Users and Roles forms may ask for. Only these functions are reachable from the page, and every
// argument is checked here before it goes to the database, which checks it again.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE = /^[A-Z]{2,4}$/;
// These two are given programme by programme: the database refuses them without one, and sets their queue itself.
export const PROGRAMME_ROLES = ["SCR", "MOF"];

export type UserAction = { fn: string; args: Record<string, unknown> };

export function parseUserAction(form: FormData): UserAction | { error: string } {
  const get = (k: string): string => String(form.get(k) ?? "").trim();
  const id = (k: string): string | null => (UUID.test(get(k)) ? get(k) : null);
  // The ticked boxes of a form that names another role are left out: they would narrow what that role sees.
  const programmes = PROGRAMME_ROLES.includes(get("role")) ? form.getAll("programme").map(String).filter((v) => UUID.test(v)) : null;
  const scope = programmes ? { p_programme_ids: programmes } : {};
  switch (get("action")) {
    case "invite":
      if (!get("email") || !ROLE.test(get("role"))) return { error: "Give an email address and a role." };
      if (programmes?.length === 0) return { error: "programmes" };
      return { fn: "invite_staff", args: { p_email: get("email"), p_name: get("name"), p_role_code: get("role"), ...scope } };
    case "grant": {
      const staff = id("staff_user_id");
      if (!staff || !ROLE.test(get("role"))) return { error: "Choose a person and a role." };
      if (programmes?.length === 0) return { error: "programmes" };
      return { fn: "grant_membership", args: { p_staff_user_id: staff, p_role_code: get("role"), ...scope } };
    }
    case "approve":
    case "reject": {
      const grant = id("grant_id");
      return grant ? { fn: "decide_membership_grant", args: { p_grant_id: grant, p_approve: get("action") === "approve" } } : { error: "That request was not found." };
    }
    case "revoke": {
      const m = id("membership_id");
      return m ? { fn: "revoke_membership", args: { p_membership_id: m } } : { error: "That role was not found." };
    }
    case "offboard": {
      const s = id("staff_user_id");
      return s ? { fn: "offboard_staff", args: { p_staff_user_id: s } } : { error: "That person was not found." };
    }
    default:
      return { error: "Unknown action." };
  }
}

// What went wrong, as a short code that travels in the address. The page turns the code into a sentence
// (userActionError in messages.ts), so the text on screen is always ours and never something a crafted link supplied.

export function userActionErrorCode(e: unknown): string {
  if (!(e instanceof ApiError)) return "failed";
  if (e.code === "42501") return e.message.includes("own access") ? "self" : "forbidden";
  if (e.code === "22023") return ({ domain_not_allowed: "domain", "unknown role": "role", "unknown staff member": "staff", "programmes required": "programmes", "already decided": "decided", expired: "expired" } as Record<string, string>)[e.message] ?? "bad_input";
  if (e.code === "23505") return "duplicate";
  if (e.code === "23514") return "check";
  return "failed";
}
