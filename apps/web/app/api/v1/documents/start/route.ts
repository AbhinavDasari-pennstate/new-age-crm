import { CONTENT_TYPES, DOCUMENT_TYPES, MAX_BYTES } from "@newage/core/documents-client";
import type { NextRequest } from "next/server";
import { answer, arrived, badInput, documentsPost } from "../../../../../lib/documents-route";

type Started = { status: string; document_id?: string; key?: string; upload_id?: string | null };

// Begins (or takes up again) the upload of one document. The database decides whether this person may send this file; the
// answer says which parts are already here, so the browser sends only the rest.
export async function POST(req: NextRequest): Promise<Response> {
  return documentsPost(req, async ({ store, body, uuid, call }) => {
    const application = uuid("application_id");
    const { doc_type: type, size, sha256, content_type: contentType } = body;
    if (!application || !(DOCUMENT_TYPES as readonly unknown[]).includes(type) || !Number.isInteger(size) || (size as number) < 1 || (size as number) > MAX_BYTES ||
        typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256) || !(CONTENT_TYPES as readonly unknown[]).includes(contentType)) return badInput();
    const r = await call<Started>("start_document", { p_application_id: application, p_doc_type: type, p_size: size, p_sha256: sha256, p_content_type: contentType });
    if (r.status !== "started" || !r.document_id || !r.key) return answer(r.status);
    const have = r.upload_id ? await arrived(store, r.key, r.upload_id, size as number) : null;
    if (have) return answer("started", { document_id: r.document_id, have });
    const uploadId = await store.begin(r.key, contentType as string);
    if (!(await call<boolean>("document_upload_opened", { p_document_id: r.document_id, p_upload_id: uploadId }))) return answer("failed", {}, 502);
    return answer("started", { document_id: r.document_id, have: [] });
  });
}
