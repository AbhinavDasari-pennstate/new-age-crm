import { MarginRow } from "../../../components/ui/margin";
import { askedCount, documentRows, parseMyDocuments } from "../../../lib/documents";
import { copy } from "../../../lib/documents-copy";
import type { Lang } from "../../../lib/messages";
import { api } from "../../../lib/session-server";
import type { SessionData } from "@newage/core/auth";

/** One application there is to send documents for, and how many the college asks for. `child` is named when it is a child's. */
export type DocumentsAsked = { id: string; child: string | null; asked: number };

/** For each application, or null when there is none to send documents for. */
export async function documentsAsked(session: SessionData): Promise<DocumentsAsked[] | null> {
  const mine = await api(session, "my_documents").then(parseMyDocuments, () => null);
  if (!mine?.applications.length) return null;
  return mine.applications.map((a) => ({ id: a.id, child: a.child, asked: askedCount(documentRows(a, Date.now())) }));
}

// "Documents" on the account page for what no step on this page shows: a line for each application that is asked for something
// and has no link of its own here (`here` are those that have one), else the plain line when no step has one.
export function DocumentsLink({ asked, here, lang }: { asked: DocumentsAsked[] | null; here: string[]; lang: Lang }) {
  if (!asked) return null;
  const c = copy(lang);
  const lines = asked.filter((a) => a.asked > 0 && !here.includes(a.id)).map((a) => ({ id: a.id, text: a.child ? c.asked.linkFor(a.child, a.asked) : c.asked.link(a.asked) }));
  if (lines.length === 0 && !asked.some((a) => here.includes(a.id))) lines.push({ id: "all", text: c.link });
  if (lines.length === 0) return null;
  return (
    <MarginRow columnClassName="pt-3">
      {lines.map((l) => (
        <a key={l.id} href={lang === "hi" ? "/account/documents?lang=hi" : "/account/documents"} className="flex min-h-11 w-fit min-w-11 items-center text-lead font-semibold text-pri underline underline-offset-4">
          {l.text}
        </a>
      ))}
    </MarginRow>
  );
}
