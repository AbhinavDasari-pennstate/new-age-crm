import type { NextRequest } from "next/server";
import { answer, arrived, badInput, documentsPost, gone } from "../../../../../lib/documents-route";

// Which parts have arrived: what the browser asks after any interruption.
export async function POST(req: NextRequest): Promise<Response> {
  return documentsPost(req, async ({ store, uuid, upload }) => {
    const id = uuid("document_id");
    if (!id) return badInput();
    const u = await upload(id);
    if (u?.finished) return answer("finished");
    const have = u?.upload_id ? await arrived(store, u.key, u.upload_id, u.size_bytes) : null;
    return have ? answer("ok", { have }) : gone();
  });
}
