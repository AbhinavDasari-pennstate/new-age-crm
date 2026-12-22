import type { NextRequest } from "next/server";
import { answer, arrived, badInput, documentsPost, gone } from "../../../../../lib/documents-route";

// Puts the parts together and, only when the whole file is there, tells the database. Repeating it is harmless.
export async function POST(req: NextRequest): Promise<Response> {
  return documentsPost(req, async ({ store, uuid, call, upload }) => {
    const id = uuid("document_id");
    if (!id) return badInput();
    const u = await upload(id);
    if (!u) return gone();
    if (!u.finished) {
      if (!u.upload_id) return gone();
      const whole = await store.complete(u.key, u.upload_id, u.size_bytes);
      if (whole === "gone") return gone();
      if (whole === "incomplete") return answer("incomplete", { have: (await arrived(store, u.key, u.upload_id, u.size_bytes)) ?? [] });
    }
    const r = await call<{ status: string }>("finish_document", { p_document_id: id });
    return answer(r.status === "finished" ? "finished" : "denied");
  });
}
