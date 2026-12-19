import { ApiError } from "@newage/core/auth";
import { checkImport, finishImport, IMPORT_FIELDS, mappingProblem, parseMapping, purgeImports, sourceHeaders, type ConsentBasis } from "@newage/core/imports";
import type { NextRequest, NextResponse } from "next/server";
import { ConfigError } from "../../../../lib/config";
import { checkDeps, createOne } from "../../../../lib/import-flow";
import { importStore } from "../../../../lib/import-store";
import type { ImportDetail } from "../../../../lib/myday-api";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

const HOME = "/staff/imports";

// The three things a person does with an import run: check it (the dry run, nothing saved), go (the leads are made), or cancel.
// The database holds the run's state and refuses a step out of order; the file store holds the sheet and is emptied by each end.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const id = c.uuid("run");
    const intent = c.get("intent");
    if (!id || !["check", "import", "cancel"].includes(intent)) return c.go(HOME, { error: "bad_input" });
    const here = `${HOME}?run=${id}`;
    try {
      const store = importStore();

      if (intent === "cancel") {
        const r = await c.call<{ cancelled: boolean; code?: string }>("import_cancel", { p_id: id });
        if (!r.cancelled) return c.go(here, { error: r.code ?? "not_ready" });
        await purgeImports(store, [id]);
        return c.go(HOME, { done: "import_cancelled" });
      }

      const run = await c.call<ImportDetail | null>("get_import", { p_id: id });
      if (!run) return c.go(HOME, { error: "not_permitted" });

      if (intent === "check") {
        if (run.status !== "uploaded") return c.go(here, { error: "not_ready" });
        const head = await sourceHeaders(store, id);
        if ("error" in head) return c.go(here, { error: head.error });
        const mapping = parseMapping((k) => c.get(k), head.headers.length);
        const problem = mappingProblem(mapping);
        // The page gets the person's column choices back ("-" is "not in the sheet"), so a refusal does not undo what they picked.
        if (problem) return c.go(here, { error: problem, keep: Object.fromEntries(IMPORT_FIELDS.map((f) => [`col_${f}`, /^\d{1,3}$/.test(c.get(`col_${f}`)) ? c.get(`col_${f}`) : "-"])) });
        const checked = await checkImport(store, id, mapping, run.source, await checkDeps(c, run.consent_basis as ConsentBasis));
        if ("error" in checked) return c.go(here, { error: checked.error });
        const saved = await c.call<{ checked: boolean; code?: string }>("import_checked", { p_id: id, p_counts: checked.counts, p_errors: checked.errors });
        if (!saved.checked) {
          if (saved.code === "not_ready") {
            // The run is not uploaded any more. A second tap on Check: the first post checked it, and its kept file is what the
            // import will read. A cancel (or a failure) that landed while this check ran: the files were purged before this check
            // wrote its kept file, so they go again. Read the run to tell the two apart; no import_fail either way.
            const now = await c.call<ImportDetail | null>("get_import", { p_id: id });
            if (!now || !["checked", "importing"].includes(now.status)) await purgeImports(store, [id]);
            return c.go(here, { error: "not_ready" });
          }
          await c.call("import_fail", { p_id: id });
          await purgeImports(store, [id]);
          return c.go(HOME, { error: saved.code ?? "failed" });
        }
        return c.go(here, { done: "import_checked" });
      }

      // import
      const begun = await c.call<{ begun: boolean; code?: string }>("import_begin", { p_id: id });
      if (!begun.begun) return c.go(here, { error: begun.code ?? "not_ready" });
      let done;
      try {
        done = await finishImport(store, id, createOne(c));
      } catch (e) {
        await c.call("import_fail", { p_id: id });
        throw e;
      }
      if ("error" in done) {
        await c.call("import_fail", { p_id: id });
        return c.go(here, { error: done.error });
      }
      const fin = await c.call<{ finished: boolean; code?: string }>("import_finish", { p_id: id, p_created: done.created, p_dropped: done.dropped_dob, p_without_consent: done.without_consent, p_errors: done.errors });
      return fin.finished ? c.go(here, { done: "import_done" }) : c.go(here, { error: fin.code ?? "failed" });
    } catch (e) {
      if (e instanceof ConfigError) return c.go(HOME, { error: "store" });
      if (e instanceof ApiError) return c.go(HOME, { error: raisedCode(e) });
      throw e;
    }
  });
}
