import { ApiError } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { figureRange, indiaDay, parsePaymentFilters, paymentsCsv, paymentsHref, type ExportPayment } from "../../../../lib/payments";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

// The accounts file of the days chosen (api.export_payments: payment.view over everything and a second factor; one privileged_read row says how
// many rows left). No name, phone or email, and no cell a spreadsheet would run. A range too big for one file is refused, not cut off.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const filters = parsePaymentFilters((k) => c.get(k));
    const { from, to } = figureRange(filters, indiaDay(new Date()));
    const back = (error: string): NextResponse => c.go(paymentsHref({ from: filters.from, to: filters.to }), { error });
    try {
      const r = await c.call<{ granted: boolean; code: string; rows?: ExportPayment[]; cut?: boolean }>("export_payments", { p_from: from, p_to: to });
      if (!r.granted || !r.rows) return back(r.code === "bad_input" ? "bad_range" : r.code);
      if (r.cut) return back("too_many");
      return new NextResponse(paymentsCsv(r.rows), {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="payments-${from}-to-${to}.csv"`, "Cache-Control": "no-store, private" },
      });
    } catch (e) {
      if (e instanceof ApiError) return back(raisedCode(e));
      throw e;
    }
  });
}
