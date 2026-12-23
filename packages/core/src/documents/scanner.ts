import type { DocumentStore } from "./store";

// Whether a file carries malware. In staging and production this will be a managed scanner that marks the S3 object with its
// verdict, read back with GetObjectTagging; it is not wired, because the AWS account does not exist. Dev and test use a
// stand-in that knows one test file.

export type Verdict = "clean" | "infected" | "pending" | "unscannable";
export type MalwareScanner = { verdict(key: string): Promise<Verdict> };

/** The industry's harmless test file (EICAR). Built from pieces: a virus scanner removes a source file that holds it whole. */
export const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}", "$EICAR-STANDARD-", "ANTIVIRUS-TEST-", "FILE!$H+H*"].join("");

/** A file that is not there is called clean: there is nothing to find in it, and the scan run then records it as missing. */
export function standInScanner(store: Pick<DocumentStore, "get">): MalwareScanner {
  return {
    async verdict(key) {
      const bytes = await store.get(key);
      return bytes && Buffer.from(bytes).includes(EICAR) ? "infected" : "clean";
    },
  };
}
