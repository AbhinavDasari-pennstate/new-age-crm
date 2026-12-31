import { ApiError } from "@newage/core/auth";
import type { NextRequest } from "next/server";
import { applicantPost } from "../../../../../lib/applicant-route";

// "Remove": the person takes back a file nobody has decided on. The database says whether it still can be, and queues the
// bytes for deletion. No file store is needed here.
const SAID = ["too_late", "closed", "denied"];

export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async ({ uuid, call, go }) => {
    const not = (error: string) => go("/account/documents", { error });
    const id = uuid("document_id");
    if (!id) return not("remove_failed");
    try {
      const status = (await call<{ status?: string } | null>("remove_document", { p_document_id: id }))?.status ?? "";
      return status === "removed" ? go("/account/documents", { done: "removed" }) : not(SAID.includes(status) ? status : "remove_failed");
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return not("remove_failed");
    }
  });
}
