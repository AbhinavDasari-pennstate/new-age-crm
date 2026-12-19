import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Lang } from "./messages";
import { readConsent, readParent, type ParentConsent, type ParentContact } from "./parent-flow";
import { link } from "./public-frame";
import type { SessionData } from "@newage/core/auth";

/** The signed-in parent for a page of the parent-led start, or a redirect to the start. */
export async function parentPage(lang: Lang): Promise<{ session: SessionData; contact: ParentContact; consent: () => Promise<ParentConsent | null> }> {
  const jar = await cookies();
  const p = readParent((n) => jar.get(n)?.value);
  if (!p) redirect(link(lang, "/parent/start"));
  return { ...p, consent: async () => readConsent((n) => jar.get(n)?.value, p.session.sub) };
}
