import { ApiError } from "@newage/core/auth";
import { renderPack, type PackInput } from "@newage/core/breach";
import { NextResponse, type NextRequest } from "next/server";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

// The incident pack as a text download. api.breach_pack lets only the DPO, with a second factor, read it, and writes the export into the audit log; the file
// names no one. It is a download, never a page, and never cached.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const id = c.uuid("breach");
    if (!id) return c.go("/staff/breach", { error: "bad_input" });
    try {
      const r = await c.call<{ granted: boolean; code?: string; breach?: PackInput; notifications?: PackInput["notifications"]; generated_at?: string }>("breach_pack", { p_id: id });
      if (!r.granted || !r.breach) return c.go(`/staff/breach/${id}`, { error: r.code ?? "not_permitted" });
      const text = renderPack({ ...r.breach, notifications: r.notifications ?? [], generated_at: r.generated_at ?? new Date().toISOString() });
      return new NextResponse(text, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="incident-${r.breach.reference}.txt"`,
          "Cache-Control": "no-store, private",
        },
      });
    } catch (e) {
      if (e instanceof ApiError) return c.go(`/staff/breach/${id}`, { error: raisedCode(e) });
      throw e;
    }
  });
}
