import type { Lang } from "@newage/core/enquiry-client";

// The applicant's own enquiry as api.my_enquiry returns it, checked. A shape the code does not know is "no enquiry shown",
// never a page with holes.
export type MyEnquiry = {
  leadId: string;
  enquiryRef: string;
  firstName: string;
  contactMasked: string | null;
  programmes: { slug: string; name: Record<Lang, string> }[];
  consents: { purpose: string; state: "given" | "withdrawn" | "superseded"; since: string; supersededAt: string | null; noticeVersion: number; label: Record<Lang, string> }[];
  // A parent who handed the profile over keeps the name, the reference and the right to pay fees.
  parentLinked: boolean;
  // A profile whose date of birth, once verified, shows under 18 with no parent: held, and erased on this day (blueprint 7.0).
  frozen: { eraseOn: string } | null;
};

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function parseMyEnquiry(json: unknown): MyEnquiry | null {
  const r = obj(json);
  if (!r || typeof r.lead_id !== "string" || typeof r.enquiry_ref !== "string") return null;
  const name = (v: unknown, fallback: string): Record<Lang, string> => {
    const o = obj(v);
    return { en: typeof o?.en === "string" ? o.en : fallback, hi: typeof o?.hi === "string" ? o.hi : typeof o?.en === "string" ? o.en : fallback };
  };
  return {
    leadId: r.lead_id,
    enquiryRef: r.enquiry_ref,
    firstName: typeof r.first_name === "string" ? r.first_name : "",
    contactMasked: typeof r.contact_masked === "string" ? r.contact_masked : null,
    programmes: (Array.isArray(r.programmes) ? r.programmes : []).flatMap((p) => {
      const o = obj(p);
      return o && typeof o.slug === "string" ? [{ slug: o.slug, name: name(o.name, o.slug) }] : [];
    }),
    parentLinked: r.parent_linked === true,
    frozen: (() => {
      const f = obj(r.frozen);
      return f && typeof f.erase_on === "string" ? { eraseOn: f.erase_on } : null;
    })(),
    consents: (Array.isArray(r.consents) ? r.consents : []).flatMap((c) => {
      const o = obj(c);
      if (!o || typeof o.purpose !== "string" || (o.state !== "given" && o.state !== "withdrawn" && o.state !== "superseded") || typeof o.since !== "string") return [];
      return [{ purpose: o.purpose, state: o.state, since: o.since, supersededAt: typeof o.superseded_at === "string" ? o.superseded_at : null, noticeVersion: typeof o.notice_version === "number" ? o.notice_version : 0, label: name(o.label, o.purpose) }];
    }),
  };
}
