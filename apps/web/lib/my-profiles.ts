import type { Lang } from "@newage/core/enquiry-client";

// api.my_profiles as the account page reads it, checked. A shape the code does not know is "no profiles shown", never a page
// with holes. A parent sees each child they own in full; a family member linked to an adult's profile sees a name and a reference.
export type ConsentView = { purpose: string; state: "given" | "withdrawn" | "superseded"; since: string; supersededAt: string | null; givenBy: string | null; label: Record<Lang, string> };
export type Turning18View = { status: string; windowEndsOn: string; recoveryRequested: boolean };
export type OwnedProfile = {
  role: "owner"; leadId: string; enquiryRef: string; firstName: string; lastName: string; relation: string; canPay: boolean; contactMasked: string | null; isAdult: boolean;
  programmes: { slug: string; name: Record<Lang, string> }[]; consents: ConsentView[]; turning18: Turning18View | null; frozen: { eraseOn: string } | null;
};
export type LinkedProfile = { role: "adult_linked"; leadId: string; enquiryRef: string; firstName: string; lastName: string; relation: string; canPay: boolean; handedOverAt: string | null };
export type MyProfiles = {
  kind: string; verified: boolean;
  claim: { status: string; windowEndsOn: string; recoveryRequested: boolean; enquiryRef: string } | null;
  profiles: (OwnedProfile | LinkedProfile)[];
};

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const names = (v: unknown, fallback: string): Record<Lang, string> => {
  const o = obj(v);
  return { en: str(o?.en, fallback), hi: str(o?.hi, str(o?.en, fallback)) };
};

export function parseMyProfiles(json: unknown): MyProfiles | null {
  const r = obj(json);
  if (!r || typeof r.kind !== "string" || !Array.isArray(r.profiles)) return null;
  const claim = obj(r.claim);
  const profiles: (OwnedProfile | LinkedProfile)[] = [];
  for (const raw of r.profiles) {
    const p = obj(raw);
    if (!p || typeof p.lead_id !== "string" || typeof p.enquiry_ref !== "string") continue;
    const base = { leadId: p.lead_id, enquiryRef: p.enquiry_ref, firstName: str(p.first_name), lastName: str(p.last_name), relation: str(p.relation), canPay: p.can_pay === true };
    if (p.role === "adult_linked") {
      profiles.push({ role: "adult_linked", ...base, handedOverAt: typeof p.handed_over_at === "string" ? p.handed_over_at : null });
      continue;
    }
    if (p.role !== "owner") continue;
    const t = obj(p.turning18);
    const f = obj(p.frozen);
    profiles.push({
      role: "owner", ...base, contactMasked: typeof p.contact_masked === "string" ? p.contact_masked : null, isAdult: p.is_adult === true,
      programmes: (Array.isArray(p.programmes) ? p.programmes : []).flatMap((x) => {
        const o = obj(x);
        return o && typeof o.slug === "string" ? [{ slug: o.slug, name: names(o.name, o.slug) }] : [];
      }),
      consents: (Array.isArray(p.consents) ? p.consents : []).flatMap((x) => {
        const o = obj(x);
        if (!o || typeof o.purpose !== "string" || (o.state !== "given" && o.state !== "withdrawn" && o.state !== "superseded") || typeof o.since !== "string") return [];
        return [{ purpose: o.purpose, state: o.state, since: o.since, supersededAt: typeof o.superseded_at === "string" ? o.superseded_at : null, givenBy: typeof o.given_by === "string" ? o.given_by : null, label: names(o.label, o.purpose) }];
      }),
      turning18: t && typeof t.status === "string" ? { status: t.status, windowEndsOn: str(t.window_ends_on), recoveryRequested: t.recovery_requested === true } : null,
      frozen: f && typeof f.erase_on === "string" ? { eraseOn: f.erase_on } : null,
    });
  }
  return {
    kind: r.kind, verified: r.verified === true,
    claim: claim && typeof claim.status === "string" ? { status: claim.status, windowEndsOn: str(claim.window_ends_on), recoveryRequested: claim.recovery_requested === true, enquiryRef: str(claim.enquiry_ref) } : null,
    profiles,
  };
}
