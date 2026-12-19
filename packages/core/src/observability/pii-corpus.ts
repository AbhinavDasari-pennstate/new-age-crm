import { randomBytes } from "node:crypto";

// Test support for every place that must keep personal data out (logs, error events, traces, analytics, the log drain).
// The values look like what an applicant types. Anything that resembles a secret is made at run time from random bytes,
// so no fixed high-entropy string sits in the repo for a secret scanner to trip on.

const b64u = (bytes: number): string => randomBytes(bytes).toString("base64url");
const hex = (bytes: number): string => randomBytes(bytes).toString("hex");

export type PiiCorpus = {
  names: string[];
  phones: string[];
  emails: string[];
  dobs: string[];
  whatsapp: string[];
  aadhaar: string[];
  tokens: string[];
};

export function piiCorpus(): PiiCorpus {
  return {
    names: ["Priya Sharma", "Rahul Verma", "Aarav Mehta", "Ananya Iyer"],
    phones: ["+919876543210", "9876543210", "+91 98765 43210", "098765-43210", "+91-98765-43210", "(+91) 9876543210", "91 9876543210"],
    emails: ["priya.sharma@example.com", "rahul_v+crm@mail.example.org"],
    dobs: ["2006-03-14", "14/03/2006", "14-03-2006", "14 March 2006", "March 14, 2006", "20060314"],
    whatsapp: ["Hi, I am Priya Sharma, my number is 9876543210, please call me about BSc Physics", "mera naam Rahul Verma hai, DOB 14/03/2006"],
    aadhaar: ["2345 6789 0123", "234567890123"],
    tokens: [`eyJ${b64u(12)}.${b64u(30)}.${b64u(24)}`, `Bearer ${b64u(24)}`, `sk_${hex(16)}`, b64u(33), "482913"],
  };
}

export const allValues = (c: PiiCorpus): string[] => [...c.names, ...c.phones, ...c.emails, ...c.dobs, ...c.whatsapp, ...c.aadhaar, ...c.tokens];

const nameWords = (c: PiiCorpus): string[] => c.names.flatMap((n) => n.split(" ")).filter((w) => w.length >= 4);

// Which corpus values show up in `output`, in any of the shapes the test cares about: the value as typed, a name word in
// any case, a phone, an Aadhaar or a date with the separators taken out, and the tokens as typed. Empty means nothing leaked.
export function leaksIn(output: string, c: PiiCorpus): string[] {
  const lower = output.toLowerCase();
  const squashed = output.replace(/[\s().+-]/g, "");
  const found: string[] = [];
  for (const v of allValues(c)) {
    if (output.includes(v)) found.push(v);
  }
  for (const w of nameWords(c)) {
    if (lower.includes(w.toLowerCase())) found.push(w);
  }
  for (const v of [...c.phones, ...c.aadhaar, ...c.dobs.filter((d) => /\d{6}/.test(d.replace(/\D/g, "")))]) {
    const digits = v.replace(/\D/g, "");
    if (digits.length >= 8 && squashed.includes(digits)) found.push(digits);
  }
  return [...new Set(found)];
}
