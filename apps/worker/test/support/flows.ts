import { expect } from "vitest";
import { OtpService } from "@newage/core/auth";
import { FakeAuthBackend, FakeCaptcha, InMemoryOtpGate } from "@newage/core/auth-fakes";
import { FakeContactProtector } from "@newage/core/enquiry-fakes";
import { ClaimService, ParentService, PostgrestParentWriter, PostgrestTurning18Writer, type ChildDraft } from "@newage/core/parent";
import { FakeDigiLocker } from "@newage/core/parent-fakes";
import { anonKey, apiUrl, call, newUser, serviceToken, stackFetch, userToken } from "./stack";

// The product's own services, pointed at the local stack, plus the one helper both flow tests use: a parent who starts a child.
export const cfg = { baseUrl: apiUrl, serviceKey: serviceToken(), anonKey, fetch: stackFetch };
export const parentWriter = new PostgrestParentWriter(cfg);
export const turning = new PostgrestTurning18Writer(cfg);
export const digilocker = new FakeDigiLocker({});
const otp = new OtpService({ captcha: new FakeCaptcha(), gate: new InMemoryOtpGate(), auth: new FakeAuthBackend(), hashSecret: "flows-secret" });
export const parents = new ParentService({ otp, writer: parentWriter, protector: new FakeContactProtector(), digilocker, endSession: async () => undefined });
export const protector = new FakeContactProtector();
export const claims = new ClaimService({ otp, writer: turning, digilocker, endSession: async () => undefined, mask: () => "s***@f***.test", protector });

/** What the claim step does after the code: sealed against the profile, so the handover can make it the profile's own contact. */
export async function sealClaimContact(userId: string, leadId: string, email: string): Promise<void> {
  expect(await turning.claimSeal(userId, await protector.protect(leadId, { email }))).toBe("sealed");
}

export type Profiles = {
  claim: { status: string; recovery_requested?: boolean } | null;
  profiles: { lead_id: string; role: string; relation: string; contact_masked?: string; consents?: { purpose: string; state: string }[]; turning18?: { status: string } | null; frozen?: unknown; can_pay: boolean }[];
};
export async function myProfiles(userId: string): Promise<Profiles> {
  const r = await call(userToken(userId), "my_profiles");
  expect(r.status).toBe(200);
  return r.json as Profiles;
}

/** A verified parent who has added one child, through the real functions. Nothing is written for the child before this call's last step. */
export async function startChild(opts: { dob: string; childPhone?: string }): Promise<{ parent: { id: string; email: string }; leadId: string; ref: string; first: string }> {
  const parent = await newUser("parent");
  expect(await parentWriter.begin(parent.id)).toEqual({ status: "ready", verified: false });
  expect(await parents.declare(parent.id, { name: "Meera Rao", dob: "1980-02-03" })).toEqual({ ok: true });
  const notice = await parentWriter.notice("en");
  if (!notice) throw new Error("the fixture has no notice to parents: regenerate it (pnpm rbac:generate)");
  const first = `Asha${Math.random().toString(36).slice(2, 8)}`;
  const draft: ChildDraft = {
    firstName: first, lastName: "Rao", state: "Telangana", programmeId: null, dob: opts.dob, relation: "parent",
    purposes: opts.childPhone ? ["counselling_contact", "contact_child_directly"] : ["counselling_contact"], childPhone: opts.childPhone ?? null, noticeId: notice.id, linkRef: null,
  };
  const added = await parents.addChild(parent.id, { channel: "email", contact: parent.email }, draft);
  if (!added.ok) throw new Error(`the child was not added: ${added.reason}`);
  return { parent, leadId: added.leadId, ref: added.enquiryRef, first };
}
