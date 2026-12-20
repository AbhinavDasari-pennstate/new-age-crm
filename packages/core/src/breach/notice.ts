import { containsAadhaar } from "../aadhaar";

// The five things a notice to a person affected must say (DPDP Rules r.7(1), blueprint C-5), in the order the templates carry them as variables {{1}} to {{5}}.
// The same five go by email, by SMS and on the portal banner. Each is at most 200 characters so it fits a message variable (messaging MAX_VARIABLE_LENGTH).
export const NOTICE_KEYS = ["what_happened", "consequences", "what_we_did", "what_to_do", "contact"] as const;
export type NoticeKey = (typeof NOTICE_KEYS)[number];
export type NoticeItems = Record<NoticeKey, string>;
export const NOTICE_MAX = 200;
export const NOTICE_LANGUAGES = ["en", "hi"] as const;
export type NoticeLanguage = (typeof NOTICE_LANGUAGES)[number];
/** English is required; Hindi is optional and, where it is missing, a Hindi reader is told in English. */
export type NoticeSet = { en: NoticeItems; hi?: NoticeItems };

export type NoticeCheck =
  | { ok: true; items: NoticeItems }
  | { ok: false; code: "empty" | "too_long" | "bad_text" | "has_aadhaar"; key: NoticeKey };

const BAD = /[\p{Cc}\p{Cf}]/u;

/** Trims and checks what the DPO typed. The first item that fails is named, so the form can point at it. A notice never carries an Aadhaar number (C-4). */
export function checkNoticeItems(raw: Partial<Record<NoticeKey, string>>): NoticeCheck {
  const items = {} as NoticeItems;
  for (const key of NOTICE_KEYS) {
    const v = (raw[key] ?? "").replace(/\s+/g, " ").trim();
    if (v === "") return { ok: false, code: "empty", key };
    if ([...v].length > NOTICE_MAX) return { ok: false, code: "too_long", key };
    if (BAD.test(v)) return { ok: false, code: "bad_text", key };
    if (containsAadhaar(v)) return { ok: false, code: "has_aadhaar", key };
    items[key] = v;
  }
  return { ok: true, items };
}

/** The values for the template's five variables, in order. */
export const noticeVars = (items: NoticeItems): string[] => NOTICE_KEYS.map((k) => items[k]);

/** The language a person is told in: their own when the incident has items in it, else English. */
export const noticeLanguage = (set: NoticeSet, want: string): NoticeLanguage => (want === "hi" && set.hi ? "hi" : "en");
