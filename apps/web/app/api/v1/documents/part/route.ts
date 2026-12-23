import type { NextRequest } from "next/server";
import { answer, badInput, documentsPost, gone } from "../../../../../lib/documents-route";
import { missingParts, partRange } from "../../../../../lib/upload";

// A signed link for one part. Its key and exact length come from the database row, never from the browser.
export async function POST(req: NextRequest): Promise<Response> {
  return documentsPost(req, async ({ store, body, uuid, upload }) => {
    const id = uuid("document_id");
    if (!id) return badInput();
    const u = await upload(id);
    if (u?.finished) return answer("finished");
    if (!u?.upload_id) return gone();
    const part = body.part;
    if (typeof part !== "number" || !missingParts(u.size_bytes, []).includes(part)) return badInput();
    const [from, to] = partRange(u.size_bytes, part);
    return answer("ok", { url: await store.partLink(u.key, u.upload_id, part, to - from) });
  });
}
