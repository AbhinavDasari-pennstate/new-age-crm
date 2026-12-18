import { describe, expect, it } from "vitest";
import { syntheticLeadSchema } from "@newage/schemas";
import { generateLeads } from "./seed";

// A 12-digit run, with at most one space or dash between digits, is how an
// Aadhaar number appears in free text. Phones and ids must never look like one.
const AADHAAR_LIKE = /(?<!\d)(?:\d[ -]?){11}\d(?!\d)/;

describe("synthetic lead seed", () => {
  const leads = generateLeads(1000);

  it("generates 1,000 leads that match the synthetic lead schema", () => {
    expect(leads).toHaveLength(1000);
    for (const lead of leads) {
      expect(syntheticLeadSchema.safeParse(lead).success).toBe(true);
    }
  });

  it("puts every phone in the reserved test range (national 0000 then six digits)", () => {
    for (const lead of leads) {
      expect(lead.phone).toMatch(/^0000\d{6}$/);
    }
    expect(new Set(leads.map((l) => l.phone)).size).toBe(1000);
  });

  it("contains no 12-digit Aadhaar-like string in any field", () => {
    for (const lead of leads) {
      for (const value of Object.values(lead)) {
        expect(value).not.toMatch(AADHAAR_LIKE);
      }
    }
  });

  it("is deterministic for the same seed and differs for another", () => {
    expect(generateLeads(50, 7)).toEqual(generateLeads(50, 7));
    expect(generateLeads(50, 7)).not.toEqual(generateLeads(50, 8));
  });

  it("guards itself: the Aadhaar-like pattern flags real-looking numbers", () => {
    expect("234567890123").toMatch(AADHAAR_LIKE);
    expect("2345 6789 0123").toMatch(AADHAAR_LIKE);
    expect("2345-6789-0123").toMatch(AADHAAR_LIKE);
    expect("0000123456").not.toMatch(AADHAAR_LIKE);
  });

  it("rejects a phone outside the reserved range", () => {
    const bad = { ...leads[0], phone: "9876543210" };
    expect(syntheticLeadSchema.safeParse(bad).success).toBe(false);
  });
});
