import type { Intake, Lang, Notice, Programme } from "@newage/core/enquiry-client";
import type { Metadata } from "next";
import { PostgrestParentWriter, type ParentPathState } from "@newage/core/parent";
import { baseConfig } from "./config";
import { college } from "./portal";
import { digiLocker, publicCatalogue } from "./services";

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

// Whether the parent-led start is open, and the way a parent proves they are an adult. Not available is closed: a page that cannot
// ask the database never offers the form.
export async function loadParentPath(): Promise<ParentPathState | null> {
  try {
    const cfg = baseConfig();
    return await new PostgrestParentWriter({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey }).pathState();
  } catch {
    return null;
  }
}

/** The way a parent proves they are an adult today: DigiLocker only when the database allows it AND an adapter is set up. */
export async function loadParentMethod(): Promise<"closed" | "digilocker" | "interim_declaration"> {
  const path = await loadParentPath();
  if (!path?.open || path.method === null) return "closed";
  return path.method === "digilocker" && digiLocker(baseConfig()).configured ? "digilocker" : "interim_declaration";
}

export async function loadParentNotice(lang: Lang): Promise<{ id: string; title: string; intro: string; withdrawal: string; fields: { key: string; label: string }[]; purposes: { purpose: string; label: string; detail: string; required: boolean }[] } | null> {
  try {
    const cfg = baseConfig();
    const n = await new PostgrestParentWriter({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey }).notice(lang);
    const b = n?.body as { title?: unknown; intro?: unknown; withdrawal?: unknown; fields?: unknown; purposes?: unknown } | undefined;
    if (!n || typeof b?.title !== "string" || typeof b.intro !== "string" || typeof b.withdrawal !== "string" || !Array.isArray(b.fields) || !Array.isArray(b.purposes)) return null;
    return { id: n.id, title: b.title, intro: b.intro, withdrawal: b.withdrawal, fields: b.fields as { key: string; label: string }[], purposes: b.purposes as { purpose: string; label: string; detail: string; required: boolean }[] };
  } catch {
    return null;
  }
}

export const pageTitle = (lang: Lang, title: string): Metadata => ({ title: `${title} | ${college(process.env, lang).name}` });

export const UNAVAILABLE: Record<Lang, string> = {
  en: "This page is not available right now. Please try again in a few minutes.",
  hi: "यह पेज अभी उपलब्ध नहीं है। कृपया कुछ मिनट बाद दोबारा कोशिश करें।",
};
