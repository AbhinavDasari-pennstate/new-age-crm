import { createHash, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryImportStore } from "../imports/store";
import { EICAR, standInScanner } from "./scanner";
import { localDocumentStore } from "./store";

// Built from pieces: a virus scanner removes a file that holds the string whole. Only the memory store ever holds it.
const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTI", "VIRUS-TEST-FILE!$H+H*"].join("");

const setup = () => {
  const store = localDocumentStore({ files: memoryImportStore(), secret: randomBytes(32), now: Date.now });
  return { store, scanner: standInScanner(store), key: `quarantine/${randomUUID()}` };
};

describe("the stand-in scanner", () => {
  it("looks for the industry's test string, byte for byte", () => {
    expect(EICAR).toBe(eicar);
    expect(createHash("sha256").update(EICAR).digest("hex")).toBe("275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f");
  });

  it("calls a file that holds it infected, also in the middle of other bytes", async () => {
    const { store, scanner, key } = setup();
    for (const body of [eicar, `%PDF-1.7\n${eicar}\n%%EOF`]) {
      await store.put(key, Buffer.from(body), "application/pdf");
      expect(await scanner.verdict(key)).toBe("infected");
    }
  });

  it("calls any other file clean, and so a file that is not there: the scan run then finds it missing", async () => {
    const { store, scanner, key } = setup();
    expect(await scanner.verdict(key)).toBe("clean");
    await store.put(key, Buffer.from(eicar.slice(1)), "application/pdf");
    expect(await scanner.verdict(key)).toBe("clean");
  });

  it("fails rather than guess when the store cannot be read", async () => {
    const scanner = standInScanner({ get: async () => Promise.reject(new Error("disk")) });
    await expect(scanner.verdict(`quarantine/${randomUUID()}`)).rejects.toThrow("disk");
  });
});
