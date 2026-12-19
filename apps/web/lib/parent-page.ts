import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Lang } from "./messages";
import { parseMyProfiles } from "./my-profiles";
import { readConsent, readParent, type ParentConsent, type ParentContact } from "./parent-flow";
import { link } from "./public-frame";
import { api } from "./session-server";
import type { SessionData } from "@newage/core/auth";

/**
 * The signed-in parent for a page of the parent-led start, or a redirect to the start. A page after the adult check passes
 * `verified`: a parent whose adult check is not done is sent back to it (the database refuses the last step anyway).
 */
export async function parentPage(lang: Lang, opts: { verified?: boolean } = {}): Promise<{ session: SessionData; contact: ParentContact; consent: () => Promise<ParentConsent | null> }> {
  const jar = await cookies();
  const p = readParent((n) => jar.get(n)?.value);
  if (!p) redirect(link(lang, "/parent/start"));
  if (opts.verified) {
    const me = await api(p.session, "my_profiles").then(parseMyProfiles, () => null);
    if (!me?.verified) redirect(link(lang, "/parent/identify"));
  }
  return { ...p, consent: async () => readConsent((n) => jar.get(n)?.value, p.session.sub) };
}
