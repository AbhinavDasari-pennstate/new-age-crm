import { createHash } from "node:crypto";
import { containsAadhaar } from "../aadhaar";
import { pdfText } from "./pdf-text";
import { type ContentType, MAX_BYTES, type ScanNote } from "./types";

// Whether an uploaded file may be kept, from its bytes alone. Nothing from inside the file is returned, logged or put in
// an error: the answer is a fixed word.

export type FileCheck = { ok: true; sha256: string; contentType: ContentType } | { ok: false; note: ScanNote };

/** What the bytes are by their first marks, whatever the file claims to be. */
function kind(bytes: Buffer): ContentType | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // Readers accept some junk before the header.
  return bytes.subarray(0, 1024 + 4).includes("%PDF-") ? "application/pdf" : null;
}

export function checkFile(bytes: Uint8Array, declared: { sha256: string; sizeBytes: number; contentType: string }): FileCheck {
  const no = (note: ScanNote): FileCheck => ({ ok: false, note });
  if (bytes.length === 0 || bytes.length > MAX_BYTES || bytes.length !== declared.sizeBytes) return no("changed");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== declared.sha256) return no("changed");
  const contentType = kind(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (!contentType || contentType !== declared.contentType) return no("wrong_type");
  if (contentType === "application/pdf") {
    const read = pdfText(bytes);
    if (read.status !== "ok") return no(read.status);
    if (containsAadhaar(read.text)) return no("aadhaar");
  }
  return { ok: true, sha256, contentType };
}
