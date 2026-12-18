import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { BlindIndexer, Envelope, LocalKeyProvider, protectContact } from "../../packages/core/src/crypto";

// `tsx ci/src/seed-contact.ts <needles-file>` prints the SQL that the dump-scan CI job loads (roadmap R1-M4), and writes the
// plaintext values it contains to <needles-file>, one per line. The job then dumps the database and ci/scan-dump.sh looks for
// every one of them. The values go through the product's own protectContact: envelope encryption, blind index, masks.
// Everything here is invented. The key is derived from a public label because it protects test data on a throwaway stack.

export const COLLEGE = "seed-college";
export const ROOT_LABEL = "newage dump-scan seed: a test key that protects nothing";
const TENANT = "dd000000-0000-4000-8000-000000000001";

type Seed = { id: string; ref: string; first: string; last: string; phone: string; email: string; alt?: string };
const SEEDS: Seed[] = [
  { id: "dd000000-0000-4000-8000-0000000000a1", ref: "DS-1", first: "Seed", last: "One", phone: "+91 98100 12345", email: "seed.one@example.test", alt: "9810012399" },
  { id: "dd000000-0000-4000-8000-0000000000a2", ref: "DS-2", first: "Seed", last: "Two", phone: "09810012346", email: "Seed.Two+form@example.test" },
  { id: "dd000000-0000-4000-8000-0000000000a3", ref: "DS-3", first: "Seed", last: "Three", phone: "9810012347", email: "seed.three@example.test", alt: "+91 98100 12398" },
  { id: "dd000000-0000-4000-8000-0000000000a4", ref: "DS-4", first: "Seed", last: "Four", phone: "919810012348", email: "seed.four@example.test" },
  { id: "dd000000-0000-4000-8000-0000000000a5", ref: "DS-5", first: "Seed", last: "Five", phone: "+14155550123", email: "seed.five@example.test" },
];

const q = (s: string | null): string => (s === null ? "null" : `'${s.replace(/'/g, "''")}'`);
const bytea = (b: Buffer | null): string => (b === null ? "null" : `'\\x${b.toString("hex")}'`);

export async function seedContact(): Promise<{ sql: string; needles: string[] }> {
  const provider = new LocalKeyProvider(createHash("sha256").update(ROOT_LABEL).digest());
  const env = new Envelope(provider, COLLEGE);
  const wrapped = (await provider.generateDataKey({ college: COLLEGE, purpose: "blind-index" })).wrapped;
  const bidx = await BlindIndexer.fromWrapped(provider, COLLEGE, wrapped);

  const leads: string[] = [];
  const contacts: string[] = [];
  const needles = new Set<string>();
  for (const s of SEEDS) {
    const p = await protectContact(env, bidx, s.id, { phone: s.phone, email: s.email, altPhone: s.alt ?? null });
    leads.push(`(${q(s.id)}, ${q(TENANT)}, ${q(s.ref)}, ${q(s.first)}, ${q(s.last)}, ${q(p.leads.phone_bidx)}, ${q(p.leads.phone_masked)}, ${q(p.leads.email_bidx)}, ${q(p.leads.email_masked)})`);
    contacts.push(`(${q(s.id)}, ${q(TENANT)}, ${bytea(p.leadContact.phone_enc)}, ${bytea(p.leadContact.email_enc)}, ${bytea(p.leadContact.alt_phone_enc)})`);
    for (const v of [s.phone, s.email, s.alt]) if (v) needles.add(v);
    // The same number in the other forms a leak could take: bare ten digits, and with the country code and no spaces.
    const digits = s.phone.replace(/\D/g, "");
    if (digits.length >= 10 && !s.phone.startsWith("+1")) needles.add(digits.slice(-10));
    if (s.phone.startsWith("+91")) needles.add(`+${digits}`);
    needles.add(s.email.toLowerCase());
  }
  const sql = [
    "-- dump-scan seed (ci/src/seed-contact.ts): invented leads, contact data through protectContact. Loaded as the migration role.",
    `insert into app.tenants (id, name) values (${q(TENANT)}, 'Dump Scan College');`,
    `insert into app.settings (singleton, tenant_id) values (true, ${q(TENANT)}) on conflict (singleton) do update set tenant_id = excluded.tenant_id;`,
    `insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_bidx, phone_masked, email_bidx, email_masked) values\n  ${leads.join(",\n  ")};`,
    `insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc) values\n  ${contacts.join(",\n  ")};`,
    "",
  ].join("\n");
  return { sql, needles: [...needles] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2];
  if (!out) {
    console.error("usage: seed-contact <needles-file>   (the SQL goes to stdout)");
    process.exit(2);
  }
  seedContact().then(({ sql, needles }) => {
    writeFileSync(out, `${needles.join("\n")}\n`);
    process.stdout.write(sql);
  });
}
