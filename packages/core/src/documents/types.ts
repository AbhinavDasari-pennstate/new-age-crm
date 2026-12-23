// The names every part of the documents feature shares. Safe in a browser: no imports. types.test.ts holds these
// lists against the check constraints in the database, so the two cannot drift.

export const DOCUMENT_TYPES = [
  "class_10", "class_12", "cuet_scorecard", "category_certificate", "income_certificate", "pwd_certificate",
  "transfer_certificate", "migration", "photo", "signature", "passport", "oci_card",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** The types DigiLocker can give us. */
export const DIGILOCKER_TYPES = ["class_10", "class_12", "category_certificate", "income_certificate"] as const satisfies readonly DocumentType[];

export const SCAN_STATUSES = ["pending", "clean", "infected", "refused", "error"] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/** Why a file is not clean. */
export const SCAN_NOTES = ["aadhaar", "locked", "wrong_type", "unreadable", "changed", "missing", "unscannable"] as const;
export type ScanNote = (typeof SCAN_NOTES)[number];

export const CONTENT_TYPES = ["application/pdf", "image/jpeg"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

export const MAX_BYTES = 10_485_760;
/** The smallest part an S3 multipart upload accepts. */
export const PART_BYTES = 5_242_880;
/** How long a signed upload or download link lives. */
export const LINK_SECONDS = 60;
