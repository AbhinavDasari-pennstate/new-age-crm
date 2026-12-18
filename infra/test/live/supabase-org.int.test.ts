import { expect, it } from "vitest";
import { SUPABASE_TIERS } from "../../src/supabase-environments";
import { liveSuite } from "./gate";

// Roadmap R1-M1: the production Supabase org has exactly one owner (the break-glass account, with MFA)
// and no other member. Needs SUPABASE_ACCESS_TOKEN and SUPABASE_PROD_ORG_SLUG. SKIPPED until the org exists.
// The management API response shape below is from Supabase's public docs and has not been run.
liveSuite("production Supabase org membership", "supabase", () => {
  it("has the break-glass owner and nobody else", async () => {
    const slug = process.env.SUPABASE_PROD_ORG_SLUG ?? "";
    expect(slug).not.toBe("");
    const res = await fetch(`https://api.supabase.com/v1/organizations/${slug}/members`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } });
    expect(res.status).toBe(200);
    const members = (await res.json()) as { role_name: string; mfa_enabled?: boolean }[];
    const owners = members.filter((m) => m.role_name === "Owner");
    expect(owners).toHaveLength(SUPABASE_TIERS.production.orgMembers.owners);
    expect(members.length - owners.length).toBe(SUPABASE_TIERS.production.orgMembers.others);
    expect(owners.every((o) => o.mfa_enabled === true)).toBe(true);
  });
});
