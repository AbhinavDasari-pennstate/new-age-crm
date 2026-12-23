import { ApiError } from "@newage/core/auth";
import { documentsRuntime } from "@newage/core/documents";
import type { NextRequest } from "next/server";
import { applicantPost } from "../../../../../lib/applicant-route";
import { to } from "../../../../../lib/http";

// "Open": the database decides whether this person may see the file and writes down that they did; they are then sent to a
// link that lives 60 seconds.
export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async ({ cfg, uuid, call, go }) => {
    const back = () => go("/account/documents", { error: "open" });
    const runtime = documentsRuntime(process.env);
    const id = uuid("document_id");
    if (!runtime || !id) return back();
    try {
      const r = await call<{ granted?: boolean; key?: string; content_type?: string } | null>("open_document", { p_document_id: id });
      return r?.granted && r.key && r.content_type ? to(cfg.appUrl, await runtime.store.readLink(r.key, r.content_type)) : back();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return back();
    }
  });
}
