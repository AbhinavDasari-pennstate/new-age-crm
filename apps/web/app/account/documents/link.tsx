import { MarginRow } from "../../../components/ui/margin";
import { parseMyDocuments } from "../../../lib/documents";
import { copy } from "../../../lib/documents-copy";
import type { Lang } from "../../../lib/messages";
import { api } from "../../../lib/session-server";
import type { SessionData } from "@newage/core/auth";

/** Whether there is an application to send documents for. */
export const hasDocuments = async (session: SessionData): Promise<boolean> => !!(await api(session, "my_documents").then(parseMyDocuments, () => null))?.applications.length;

// "Documents" on the account page, only once there is an application to send them for.
export async function DocumentsLink({ session, lang }: { session: SessionData; lang: Lang }) {
  if (!(await hasDocuments(session))) return null;
  return (
    <MarginRow columnClassName="pt-3">
      <a href={lang === "hi" ? "/account/documents?lang=hi" : "/account/documents"} className="inline-flex min-h-11 min-w-11 items-center text-lead font-semibold text-pri underline underline-offset-4">
        {copy(lang).link}
      </a>
    </MarginRow>
  );
}
