import { FAKE } from "./env";
import { sealMessage } from "./messaging";

// What the webhook and the worker would have written for the Inbox specs. Texts are encrypted here, bound to their conversation, as the app opens them.
export const COUNSELLOR_ID = "00000000-0000-4000-8000-0000000000a3"; // Ravi, who signs in as a counsellor
export const AARAV = "00000000-0000-4000-8000-000000000a01"; // a parent's son
export const ANAYA = "00000000-0000-4000-8000-000000000a02"; // the same parent's daughter, on the same number
export const PARENT_CONV = "00000000-0000-4000-8000-000000000b01";
export const OTHER_CONV = "00000000-0000-4000-8000-000000000b02";
export const STRANGER_CONV = "00000000-0000-4000-8000-000000000b03";
export const SMS_CONV = "00000000-0000-4000-8000-000000000b04";
export const RESTRICTED_CONV = "00000000-0000-4000-8000-000000000b05";
export const ONHOLD_CONV = "00000000-0000-4000-8000-000000000b06";
export const ONHOLD_LEAD = "00000000-0000-4000-8000-000000000a06"; // a profile that now holds the number a held thread came from
export const COLLEAGUE = "00000000-0000-4000-8000-0000000000a9"; // another counsellor, whom nobody signs in as
export const FARHAN = "00000000-0000-4000-8000-000000000a04"; // a profile on an SMS number
export const HINDI_QUESTION = "नमस्ते, बेटी की बीएससी भौतिकी की फ़ीस कितनी है और क्या हॉस्टल मिलेगा?";
export const HOUR = 3600_000;

const post = async (path: string, body: unknown): Promise<void> => {
  await fetch(`${FAKE}${path}`, { method: "POST", body: JSON.stringify(body) });
};

/** A parent with two children on one WhatsApp number, who has just written a question in Hindi. Both children are Ravi's. */
export async function seedParentWithTwoChildren(o: { agoMs?: number; consent?: boolean } = {}): Promise<void> {
  const optIn = o.consent === false ? [] : ["whatsapp", "sms"];
  await post("/__test/inbox-seed", {
    leads: [
      { id: AARAV, enquiry_ref: "NA-26-000201", first_name: "Aarav", last_name: "Verma", phone_masked: "98xxxxxx41", phone_bidx: "bidx-verma", owner_id: COUNSELLOR_ID, optIn },
      { id: ANAYA, enquiry_ref: "NA-26-000202", first_name: "Anaya", last_name: "Verma", phone_masked: "98xxxxxx41", phone_bidx: "bidx-verma", owner_id: COUNSELLOR_ID, optIn },
    ],
    conversations: [
      {
        id: PARENT_CONV, channel: "whatsapp", phone_bidx: "bidx-verma", phone_masked: "98xxxxxx41", unread_count: 1, assigned_to: null, selected_lead_id: null,
        messages: [{ direction: "inbound", body_enc: await sealMessage(HINDI_QUESTION, PARENT_CONV), ago: o.agoMs ?? 20 * 60_000 }],
      },
    ],
  });
}

/** A second thread: one profile on a number, a question that came a while ago, and a reply already sent. */
export async function seedAnswered(): Promise<void> {
  await post("/__test/inbox-seed", {
    leads: [{ id: "00000000-0000-4000-8000-000000000a03", enquiry_ref: "NA-26-000203", first_name: "Rohan", last_name: "Das", phone_masked: "98xxxxxx52", phone_bidx: "bidx-das", owner_id: COUNSELLOR_ID }],
    conversations: [
      {
        id: OTHER_CONV, channel: "whatsapp", phone_bidx: "bidx-das", phone_masked: "98xxxxxx52", unread_count: 0, assigned_to: null, selected_lead_id: null,
        messages: [
          { direction: "inbound", body_enc: await sealMessage("Is the open day on Saturday?", OTHER_CONV), ago: 3 * HOUR + 4 * 60_000, lead_id: "00000000-0000-4000-8000-000000000a03" },
          { direction: "outbound", body_enc: await sealMessage("Yes, at 10 am.", OTHER_CONV), ago: 3 * HOUR, status: "sent", actor: COUNSELLOR_ID, lead_id: "00000000-0000-4000-8000-000000000a03", picked: true },
        ],
      },
    ],
  });
}

/** A number nobody on file holds: its text is kept for a few days and nobody answers it here. */
export async function seedStranger(o: { agoMs?: number } = {}): Promise<void> {
  await post("/__test/inbox-seed", {
    conversations: [{ id: STRANGER_CONV, channel: "whatsapp", phone_bidx: "bidx-nobody", phone_masked: "70xxxxxx99", unread_count: 1, assigned_to: null, selected_lead_id: null, messages: [{ direction: "inbound", body_enc: await sealMessage("Hello, is admission still open?", STRANGER_CONV), ago: o.agoMs ?? 2 * HOUR }] }],
  });
}

/** The parent's thread when a colleague has already picked the other child: Ravi owns Anaya, the colleague owns Aarav, and the thread is on Aarav. */
export async function seedColleaguePick(): Promise<void> {
  await post("/__test/inbox-seed", {
    leads: [
      { id: AARAV, enquiry_ref: "NA-26-000201", first_name: "Aarav", last_name: "Verma", phone_masked: "98xxxxxx41", phone_bidx: "bidx-verma", owner_id: COLLEAGUE },
      { id: ANAYA, enquiry_ref: "NA-26-000202", first_name: "Anaya", last_name: "Verma", phone_masked: "98xxxxxx41", phone_bidx: "bidx-verma", owner_id: COUNSELLOR_ID },
    ],
    conversations: [
      {
        id: PARENT_CONV, channel: "whatsapp", phone_bidx: "bidx-verma", phone_masked: "98xxxxxx41", unread_count: 1, assigned_to: null, selected_lead_id: AARAV,
        messages: [{ direction: "inbound", body_enc: await sealMessage(HINDI_QUESTION, PARENT_CONV), ago: 20 * 60_000, lead_id: AARAV, picked: true }],
      },
    ],
  });
}

/** A profile on an SMS number, who has written: only a template can answer an SMS. */
export async function seedSmsThread(): Promise<void> {
  await post("/__test/inbox-seed", {
    leads: [{ id: FARHAN, enquiry_ref: "NA-26-000204", first_name: "Farhan", last_name: "Khan", phone_masked: "95xxxxxx64", phone_bidx: "bidx-sms", owner_id: COUNSELLOR_ID }],
    conversations: [{ id: SMS_CONV, channel: "sms", phone_bidx: "bidx-sms", phone_masked: "95xxxxxx64", unread_count: 1, assigned_to: null, selected_lead_id: null, messages: [{ direction: "inbound", body_enc: await sealMessage("Fee kab tak bharni hai?", SMS_CONV), ago: HOUR, lead_id: FARHAN }] }],
  });
}

/** A number whose only profile is held under 18: its thread is nobody's, and it is no stranger's either. */
export async function seedRestricted(): Promise<void> {
  await post("/__test/inbox-seed", {
    leads: [{ id: "00000000-0000-4000-8000-000000000a05", enquiry_ref: "NA-26-000205", first_name: "Meghna", last_name: "Rao", phone_masked: "93xxxxxx21", phone_bidx: "bidx-held", owner_id: COUNSELLOR_ID, restricted: true }],
    conversations: [{ id: RESTRICTED_CONV, channel: "whatsapp", phone_bidx: "bidx-held", phone_masked: "93xxxxxx21", unread_count: 1, assigned_to: null, selected_lead_id: null, hold: false, messages: [{ direction: "inbound", body_enc: await sealMessage("Hello", RESTRICTED_CONV), ago: HOUR }] }],
  });
}

/** A stranger's thread whose number has since got a profile: its text is still on hold, and it joins the profile on the next minute's step. */
export async function seedOnHold(): Promise<void> {
  await post("/__test/inbox-seed", {
    leads: [{ id: ONHOLD_LEAD, enquiry_ref: "NA-26-000206", first_name: "Isha", last_name: "Nair", phone_masked: "96xxxxxx33", phone_bidx: "bidx-onhold", owner_id: COUNSELLOR_ID }],
    conversations: [{ id: ONHOLD_CONV, channel: "whatsapp", phone_bidx: "bidx-onhold", phone_masked: "96xxxxxx33", unread_count: 1, assigned_to: null, selected_lead_id: null, hold: true, messages: [{ direction: "inbound", body_enc: await sealMessage("Hello, is the form out yet?", ONHOLD_CONV), ago: HOUR }] }],
  });
}

/** n strangers who have each written once, for the count in the navigation. */
export async function seedManyStrangers(n: number): Promise<void> {
  const conversations = await Promise.all(Array.from({ length: n }, async (_, i) => {
    const id = `00000000-0000-4000-8000-${String(0xc000 + i).padStart(12, "0")}`;
    return { id, channel: "whatsapp", phone_bidx: `bidx-bulk-${i}`, phone_masked: "70xxxxxx00", unread_count: 1, assigned_to: null, selected_lead_id: null, messages: [{ direction: "inbound", body_enc: await sealMessage("Hello", id), ago: HOUR }] };
  }));
  await post("/__test/inbox-seed", { conversations });
}

/** The parent writes again. */
export async function arrives(conversation: string, text: string): Promise<void> {
  await fetch(`${FAKE}/__test/inbox-arrive?conversation=${conversation}&body_enc=${encodeURIComponent(await sealMessage(text, conversation))}`);
}

/** The worker sends what is waiting; `text` is what the person reads in the thread afterwards. */
export async function workerSends(conversation: string, text: string): Promise<void> {
  await fetch(`${FAKE}/__test/inbox-deliver?body_enc=${encodeURIComponent(await sealMessage(text, conversation))}`);
}
