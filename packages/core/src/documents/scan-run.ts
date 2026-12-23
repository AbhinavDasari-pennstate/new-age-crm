import { rpc } from "../auth/api-client";
import { checkFile } from "./check";
import type { MalwareScanner } from "./scanner";
import type { DocumentStore } from "./store";
import type { ScanNote, ScanStatus } from "./types";

// One pass of the worker over the files people uploaded, then over the queue of files to delete. A file is released only when
// the scanner and our own check both pass it. Anything that goes wrong records nothing, so the file is asked for again. What
// is returned and logged is counts: never a key, an id or the words of an error.

/** A file waiting longer than this raises an alarm. */
const LATE_SECONDS = 3600;

export type ScanCounts = { clean: number; infected: number; refused: number; error: number; waiting: number; failed: number; deleted: number; late: number };

type Waiting = { id: string; key: string; sha256: string; size_bytes: number; content_type: string; waiting_seconds: number };

export type ScanDeps = {
  store: DocumentStore;
  scanner: MalwareScanner;
  baseUrl: string;
  serviceKey: string;
  fetch?: typeof fetch;
  log: { error(event: string, fields?: Record<string, unknown>): void };
};

export async function runDocumentScan(d: ScanDeps): Promise<ScanCounts> {
  const cfg = { baseUrl: d.baseUrl, apiKey: d.serviceKey, token: d.serviceKey, ...(d.fetch ? { fetch: d.fetch } : {}) };
  const counts: ScanCounts = { clean: 0, infected: 0, refused: 0, error: 0, waiting: 0, failed: 0, deleted: 0, late: 0 };
  const record = (f: Waiting, status: ScanStatus, note: ScanNote | null, sha256: string | null = null, contentType: string | null = null) =>
    rpc<boolean>(cfg, "svc_document_result", { p_id: f.id, p_status: status, p_note: note, p_sha256: sha256, p_content_type: contentType });

  /** The verdict recorded, or null when the file is left waiting. */
  async function judge(f: Waiting): Promise<"clean" | "infected" | "refused" | "error" | null> {
    const verdict = await d.scanner.verdict(f.key);
    if (verdict === "infected") {
      await record(f, "infected", null);
      return "infected";
    }
    if (verdict === "unscannable") {
      await record(f, "error", "unscannable");
      return "error";
    }
    // Only the word "clean" goes on.
    if (verdict !== "clean") return null;
    const bytes = await d.store.get(f.key);
    if (!bytes) {
      await record(f, "error", "missing");
      return "error";
    }
    const check = checkFile(bytes, { sha256: f.sha256, sizeBytes: f.size_bytes, contentType: f.content_type });
    if (!check.ok) {
      await record(f, "refused", check.note);
      return "refused";
    }
    // The bytes that were checked are the bytes stored: they are not read again.
    const released = f.key.replace(/^quarantine\//, "documents/");
    await d.store.put(released, bytes, check.contentType);
    // If this call fails we do not know whether it was saved, so the copy stays and the next pass decides.
    if (!(await record(f, "clean", null, check.sha256, check.contentType))) await d.store.delete(released);
    return "clean";
  }

  // Page by page, each page behind the last file of the one before: files that stay waiting do not hide the newer ones.
  let after: string | null = null;
  let page: Waiting[];
  do {
    page = await rpc<Waiting[]>(cfg, "svc_documents_to_scan", { p_limit: 100, p_after: after });
    for (const f of page) {
      let outcome: Awaited<ReturnType<typeof judge>> | "failed";
      try {
        outcome = await judge(f);
      } catch {
        outcome = "failed";
      }
      counts[outcome ?? "waiting"] += 1;
      if ((outcome === null || outcome === "failed") && f.waiting_seconds > LATE_SECONDS) counts.late += 1;
      after = f.id;
    }
  } while (page.length === 100);

  for (const f of await rpc<{ id: string; key: string }[]>(cfg, "svc_files_to_delete", { p_limit: 100 })) {
    try {
      await d.store.delete(f.key);
      await rpc(cfg, "svc_file_deleted", { p_id: f.id });
      counts.deleted += 1;
    } catch {
      counts.failed += 1;
    }
  }

  if (counts.late > 0) d.log.error("documents.scan_late", { count: counts.late });
  return counts;
}
