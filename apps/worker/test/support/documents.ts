import { createHash, randomBytes } from "node:crypto";
import { expect } from "vitest";
import { type DocumentType, localDocumentStore, runDocumentScan, standInScanner } from "@newage/core/documents";
import { defaultNotices } from "@newage/core/enquiry";
import { memoryImportStore } from "@newage/core/imports";
import { ID } from "@newage/core/rbac";
import { apiUrl, call, serviceToken, stackFetch, userToken } from "./stack";

// What malware.int.test.ts and signed-url.int.test.ts share: a store held in memory (the test virus must never reach a disk),
// a clock the test can move, and the applicant of the fixture's first application uploading through the real functions.
export const PDF = "application/pdf";
export const files = memoryImportStore();
export const clock = { ahead: 0 };
export const store = localDocumentStore({ files, secret: randomBytes(32), now: () => Date.now() + clock.ahead });
export const applicant = userToken(ID.holder.APL);

/** The applicant agrees to application processing, as the form asks before a draft is made: no file is taken without it. */
let agreed: Promise<void> | undefined;
async function agree(): Promise<void> {
  const notices = defaultNotices({ en: "Flows College", hi: "फ़्लोज़ कॉलेज" });
  const { en } = (await call(serviceToken(), "svc_publish_consent_notice", { p_en: notices.en, p_hi: notices.hi })).json as { en: string };
  expect((await call(applicant, "give_application_consent", { p_lead_id: ID.lead.L1, p_notice_id: en })).json).toEqual({ status: "given" });
}

export async function upload(type: DocumentType, bytes: Uint8Array): Promise<{ id: string; uuid: string }> {
  await (agreed ??= agree());
  const started = await call(applicant, "start_document", {
    p_application_id: ID.application.a1, p_doc_type: type, p_size: bytes.length, p_sha256: createHash("sha256").update(bytes).digest("hex"), p_content_type: PDF,
  });
  expect(started.json).toMatchObject({ status: "started" });
  const { document_id: id, key } = started.json as { document_id: string; key: string };
  const uploadId = await store.begin(key, PDF);
  expect((await call(applicant, "document_upload_opened", { p_document_id: id, p_upload_id: uploadId })).json).toBe(true);
  expect(await store.receive(await store.partLink(key, uploadId, 1, bytes.length), async () => bytes)).toEqual({ status: 200 });
  expect(await store.complete(key, uploadId, bytes.length)).toBe("done");
  expect((await call(applicant, "finish_document", { p_document_id: id })).json).toEqual({ status: "finished" });
  return { id, uuid: key.replace("quarantine/", "") };
}

/** One pass of the worker's scan, with the service key, as the worker runs it. */
export const scan = () =>
  runDocumentScan({ store, scanner: standInScanner(store), baseUrl: apiUrl, serviceKey: serviceToken(), fetch: stackFetch, log: { error: () => undefined } });

export const open = async (id: string, token = applicant) => (await call(token, "open_document", { p_document_id: id })).json;
