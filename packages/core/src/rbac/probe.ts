import type { Model } from "./model";
import { apiExpectation, principals } from "./oracle";

// What the PostgREST probe saw for one principal: the kind api.whoami() reported, and the lead ids
// (as fixture labels, sorted) api.list_leads() returned. 'denied' stands for a 401 or 403.
export type Observation = { principal: string; whoami: string; listLeads: string };

// Every principal must be observed once, and must have got exactly what the matrix allows. Each line
// of the result is one mismatch, tagged [probe-mismatch] for the CI job and its self-test.
export function probeMismatches(model: Model, observed: Observation[]): string[] {
  const out: string[] = [];
  for (const p of principals()) {
    const seen = observed.filter((o) => o.principal === p.label);
    if (seen.length !== 1) {
      out.push(`[probe-mismatch] ${p.label}: observed ${seen.length} times, expected once`);
      continue;
    }
    const got = seen[0] as Observation;
    const want = apiExpectation(model, p);
    if (got.whoami !== want.whoami) out.push(`[probe-mismatch] ${p.label}: rpc/whoami returned "${got.whoami}", the matrix allows "${want.whoami}"`);
    if (got.listLeads !== want.listLeads) out.push(`[probe-mismatch] ${p.label}: rpc/list_leads returned "${got.listLeads}", the matrix allows "${want.listLeads}"`);
  }
  for (const o of observed) if (!principals().some((p) => p.label === o.principal)) out.push(`[probe-mismatch] ${o.principal}: not a principal of the matrix`);
  return out;
}
