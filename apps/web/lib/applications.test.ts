import { describe, expect, it } from "vitest";
import { APPLICATION_STATUSES, scrutinyOpens } from "./applications";

// R2-M5: which rows of the list open the officer's scrutiny page. The statuses are the ones the database's gate answers for.
describe("scrutinyOpens", () => {
  const opens = (roles: string[]) => APPLICATION_STATUSES.filter((s) => scrutinyOpens(roles, s));
  it("is each officer's own statuses, and nobody else's", () => {
    expect(opens(["SCR"])).toEqual(["fee_paid", "under_scrutiny"]);
    expect(opens(["MOF"])).toEqual(["fee_paid", "under_scrutiny", "docs_verified"]);
    expect(opens(["SCR", "MOF"])).toEqual(["fee_paid", "under_scrutiny", "docs_verified"]);
    expect(opens(["DIR", "TL", "CNS", "ADM"])).toEqual([]);
  });
});
