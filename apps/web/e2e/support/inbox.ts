import { FAKE } from "./env";
import { sealMessage } from "./messaging";

// What the webhook and the worker would have written for the Inbox specs. Texts are encrypted here, bound to their conversation, as the app opens them.
export const COUNSELLOR_ID = "00000000-0000-4000-8000-0000000000a3"; // Ravi, who signs in as a counsellor
export const AARAV = "00000000-0000-4000-8000-000000000a01"; // a parent's son
export const ANAYA = "00000000-0000-4000-8000-000000000a02"; // the same parent's daughter, on the same number
export const PARENT_CONV = "00000000-0000-4000-8000-000000000b01";
export const OTHER_CONV = "00000000-0000-4000-8000-000000000b02";
export const STRANGER_CONV = "00000000-0000-4000-8000-000000000b03";
export const HINDI_QUESTION = "नमस्ते, बेटी की बीएससी भौतिकी की फ़ीस कितनी है और क्या हॉस्टल मिलेगा?";
export const HOUR = 3600_000;

const post = async (path: string, body: unknown): Promise<void> => {
  await fetch(`${FAKE}${path}`, { method: "POST", body: JSON.stringify(body) });
};

/** A parent with two children on one WhatsApp number, who has just written a question in Hindi. Both children are Ravi's. */
export async function seedParentWithTwoChildren(o: { agoMs?: number } = {}): Promise<void> {
  await post("/__test/inbox-seed", {
    leads: [
      { id: AARAV, enquiry_ref: "NA-26-000201", first_name: "Aarav", last_name: "Verma", phone_masked: "98xxxxxx41", phone_bidx: "bidx-verma", owner_id: COUNSELLOR_ID },
      { id: ANAYA, enquiry_ref: "NA-26-000202", first_name: "Anaya", last_name: "Verma", phone_masked: "98xxxxxx41", phone_bidx: "bidx-verma", owner_id: COUNSELLOR_ID },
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
export async function seedStranger(): Promise<void> {
  await post("/__test/inbox-seed", {
    conversations: [{ id: STRANGER_CONV, channel: "whatsapp", phone_bidx: "bidx-nobody", phone_masked: "70xxxxxx99", unread_count: 1, assigned_to: null, selected_lead_id: null, messages: [{ direction: "inbound", body_enc: await sealMessage("Hello, is admission still open?", STRANGER_CONV), ago: 2 * HOUR }] }],
  });
}

/** The parent writes again. */
export async function arrives(conversation: string, text: string): Promise<void> {
  await fetch(`${FAKE}/__test/inbox-arrive?conversation=${conversation}&body_enc=${encodeURIComponent(await sealMessage(text, conversation))}`);
}

/** The worker sends what is waiting; `text` is what the person reads in the thread afterwards. */
export async function workerSends(conversation: string, text: string): Promise<void> {
  await fetch(`${FAKE}/__test/inbox-deliver?body_enc=${encodeURIComponent(await sealMessage(text, conversation))}`);
}
