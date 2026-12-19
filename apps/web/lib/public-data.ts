import type { Intake, Lang, Notice, Programme } from "@newage/core/enquiry-client";
import type { Metadata } from "next";
import { baseConfig } from "./config";
import { college } from "./portal";
import { publicCatalogue } from "./services";

// The anonymous reads behind the public pages. Anything that goes wrong (not configured, database down, an answer in a shape
// the code does not know) is "not available right now" on the page, never a stack trace and never half a page.
export async function loadCatalogue(): Promise<{ programmes: Programme[]; intakes: Intake[] } | null> {
  try {
    const c = publicCatalogue(baseConfig());
    const [programmes, intakes] = await Promise.all([c.programmes(), c.intakes()]);
    return { programmes, intakes };
  } catch {
    return null;
  }
}

export async function loadNotice(lang: Lang): Promise<Notice | null> {
  try {
    return await publicCatalogue(baseConfig()).notice(lang);
  } catch {
    return null;
  }
}

export const pageTitle = (lang: Lang, title: string): Metadata => ({ title: `${title} | ${college(process.env, lang).name}` });

export const UNAVAILABLE: Record<Lang, string> = {
  en: "This page is not available right now. Please try again in a few minutes.",
  hi: "यह पेज अभी उपलब्ध नहीं है। कृपया कुछ मिनट बाद दोबारा कोशिश करें।",
};
