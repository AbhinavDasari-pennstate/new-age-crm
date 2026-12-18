import type { SyntheticLead } from "@newage/schemas";

const firstNames = [
  "Aarav", "Diya", "Ishaan", "Ananya", "Vihaan", "Meera", "Arjun", "Kavya",
  "Rohan", "Saanvi", "Kabir", "Nisha", "Aditya", "Priya", "Karthik", "Lakshmi",
];
const lastNames = [
  "Sharma", "Iyer", "Reddy", "Patel", "Nair", "Singh", "Das", "Mehta",
  "Gupta", "Pillai", "Khan", "Joshi", "Menon", "Verma", "Rao", "Banerjee",
];

// mulberry32: a small seeded generator so the same seed gives the same leads.
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 7919 is prime, so i * 7919 mod 1,000,000 is unique for i below 1,000,000.
const phoneFor = (i: number) => `0000${String((i * 7919) % 1_000_000).padStart(6, "0")}`;

export function generateLeads(count: number, seed = 1): SyntheticLead[] {
  const next = prng(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
  return Array.from({ length: count }, (_, i) => {
    const first = pick(firstNames);
    const last = pick(lastNames);
    return {
      id: `lead-${i + 1}`,
      fullName: `${first} ${last}`,
      phone: phoneFor(i + 1),
      email: `${first}.${last}.${i + 1}@example.invalid`.toLowerCase(),
    };
  });
}
