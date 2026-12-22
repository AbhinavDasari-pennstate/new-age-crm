import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { kmsApi } from "@newage/core/aws";
import { Envelope, KmsKeyProvider, LocalKeyProvider, BlindIndexer, protectContact } from "@newage/core/crypto";
import { toPgBytea } from "@newage/core/leads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch, fakeKms, kmsRefusal, TEST_KEY_ROOT } from "../../../../lib/test-support";

vi.mock("../../../../lib/session-server", () => ({ requireStaff: async () => ({ kind: "staff", accessToken: "AT", lang: "en" }) }));
vi.mock("@newage/core/aws", async (original) => {
  const real = await original<typeof import("@newage/core/aws")>();
  return { ...real, kmsApi: vi.fn(real.kmsApi) };
});
const { revealAction } = await import("./reveal");

const LEAD = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

// What the database holds for this lead: the phone as ciphertext bound to the lead's id.
async function stored(leadId: string, phone: string): Promise<string> {
  const env = await cryptoEnv();
  const provider = new LocalKeyProvider(TEST_KEY_ROOT);
  const bidx = await BlindIndexer.fromWrapped(provider, "stjohns", Buffer.from(env.BLIND_INDEX_KEY_WRAPPED ?? "", "base64"));
  const p = await protectContact(new Envelope(provider, "stjohns"), bidx, leadId, { phone });
  return toPgBytea(p.leadContact.phone_enc) as string;
}

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reveal a contact value", () => {
  it("with no reason it uses the everyday read, and decrypts here", async () => {
    const f = fakeFetch({ read_contact: { json: [{ granted: true, code: "ok", ciphertext: await stored(LEAD, "+919876543210") }] } });
    vi.stubGlobal("fetch", f.fetch);
    const r = await revealAction(null, form({ lead: LEAD, field: "phone" }));
    expect(r).toEqual({ field: "phone", value: "+919876543210" });
    expect(f.calls[0]?.url).toBe("https://sb.test/rest/v1/rpc/read_contact");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_field: "phone", p_lead_id: LEAD });
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
  });

  it("with a reason it uses api.reveal, and asks for a real reason first", async () => {
    const f = fakeFetch({ "rpc/reveal": { json: [{ granted: true, code: "ok", ciphertext: await stored(LEAD, "+919876543210") }] } });
    vi.stubGlobal("fetch", f.fetch);
    expect(await revealAction(null, form({ lead: LEAD, field: "phone", reason: "short" }))).toEqual({ field: "phone", code: "reason_short" });
    expect(f.calls).toEqual([]);
    expect(await revealAction(null, form({ lead: LEAD, field: "phone", reason: "parent asked on the phone" }))).toEqual({ field: "phone", value: "+919876543210" });
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_field: "phone", p_subject_id: LEAD, p_reason: "parent asked on the phone" });
  });

  it("refuses an Aadhaar number in a reason before calling reveal", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const reason = "Check 23456789012" + verhoeffCheckDigit("23456789012");
    expect(await revealAction(null, form({ lead: LEAD, field: "phone", reason }))).toEqual({ field: "phone", code: "has_aadhaar" });
    expect(f.calls).toEqual([]);
  });

  it("shows the database's refusal as its code and gives no value", async () => {
    vi.stubGlobal("fetch", fakeFetch({ read_contact: { json: [{ granted: false, code: "not_permitted", ciphertext: null }] } }).fetch);
    expect(await revealAction(null, form({ lead: LEAD, field: "email" }))).toEqual({ field: "email", code: "not_permitted" });
  });

  it("never shows a value whose ciphertext belongs to another lead", async () => {
    vi.stubGlobal("fetch", fakeFetch({ read_contact: { json: [{ granted: true, code: "ok", ciphertext: await stored(OTHER, "+919876543210") }] } }).fetch);
    expect(await revealAction(null, form({ lead: LEAD, field: "phone" }))).toEqual({ field: "phone", code: "failed" });
  });

  // The blind index key unwraps, or does not; the value's own data key is unwrapped after it, when the first is already cached.
  it.each(["blind-index", "field-encryption"])("says the keys cannot be used when KMS will not unwrap the %s key", async (purpose) => {
    const kms = fakeKms();
    const decrypt: typeof kms.api.decrypt = (a) => (a.context.purpose === purpose ? Promise.reject(kmsRefusal()) : kms.api.decrypt(a));
    vi.mocked(kmsApi).mockResolvedValueOnce({ ...kms.api, decrypt });
    const wrapped = await kms.wrappedFor("stjohns");
    const provider = new KmsKeyProvider(kms.api, "staging");
    const bidx = await BlindIndexer.fromWrapped(provider, "stjohns", Buffer.from(wrapped, "base64"));
    const sealed = toPgBytea((await protectContact(new Envelope(provider, "stjohns"), bidx, LEAD, { phone: "+919876543210" })).leadContact.phone_enc) as string;
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("BLIND_INDEX_KEY_WRAPPED", wrapped);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.stubGlobal("fetch", fakeFetch({ read_contact: { json: [{ granted: true, code: "ok", ciphertext: sealed }] } }).fetch);
    expect(await revealAction(null, form({ lead: LEAD, field: "phone" }))).toEqual({ field: "phone", code: "crypto" });
  });

  it("refuses a field or a lead it does not know, and a server with no contact key", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(await revealAction(null, form({ lead: LEAD, field: "dob" }))).toEqual({ field: "", code: "bad_input" });
    expect(await revealAction(null, form({ lead: "x", field: "phone" }))).toEqual({ field: "", code: "bad_input" });
    expect(f.calls).toEqual([]);
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("AWS_REGION", "");
    vi.stubGlobal("fetch", fakeFetch({ read_contact: { json: [{ granted: true, code: "ok", ciphertext: "\\x00" }] } }).fetch);
    expect(await revealAction(null, form({ lead: LEAD, field: "phone" }))).toEqual({ field: "phone", code: "crypto" });
  });
});
