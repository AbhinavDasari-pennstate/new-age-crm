import { ApiError } from "@newage/core/auth";

// What the Users and Roles forms may ask for. Only these functions are reachable from the page, and every
// argument is checked here before it goes to the database, which checks it again.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE = /^[A-Z]{2,4}$/;

export type UserAction = { fn: string; args: Record<string, unknown> };

export function parseUserAction(form: FormData): UserAction | { error: string } {
  const get = (k: string): string => String(form.get(k) ?? "").trim();
  const id = (k: string): string | null => (UUID.test(get(k)) ? get(k) : null);
  switch (get("action")) {
    case "invite":
      if (!get("email") || !ROLE.test(get("role"))) return { error: "Give an email address and a role." };
      return { fn: "invite_staff", args: { p_email: get("email"), p_name: get("name"), p_role_code: get("role") } };
    case "grant": {
      const staff = id("staff_user_id");
      return staff && ROLE.test(get("role")) ? { fn: "grant_membership", args: { p_staff_user_id: staff, p_role_code: get("role") } } : { error: "Choose a person and a role." };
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
  if (e.code === "22023") return ({ domain_not_allowed: "domain", "unknown role": "role", "unknown staff member": "staff", "already decided": "decided", expired: "expired" } as Record<string, string>)[e.message] ?? "bad_input";
  if (e.code === "23505") return "duplicate";
  if (e.code === "23514") return "check";
  return "failed";
}
