import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { parseLang, type Lang } from "../../../lib/messages";
import { admissionsContact } from "../../../lib/config";
import { AdmissionsLinks, DobFields, H1, Say } from "../../../lib/page-bits";
import { asksOffice, IDENTIFY_ERRORS, lookup } from "../../../lib/parent-copy";
import { readTyped, TYPED_COOKIE } from "../../../lib/parent-flow";
import { parentPage } from "../../../lib/parent-page";
import { link, PublicFrame } from "../../../lib/public-frame";
import { loadParentMethod } from "../../../lib/public-data";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

type Copy = { title: string; lede: string; name: string; dob: string; dobHint: string; declare: string; confirm: string; why: string; dl: string; dlLede: string };
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Confirm that you are an adult",
    lede: "Your contact is confirmed. Before your child's details are taken, we need to know that you are 18 or over.",
    name: "Your full name",
    dob: "Your date of birth",
    dobHint: "We check that you are 18 or over and do not keep the date.",
    declare: "I am the parent or legal guardian of the child I am about to add, and these details are true.",
    confirm: "Confirm and continue",
    why: "Why we ask",
    dl: "Confirm with DigiLocker",
    dlLede: "DigiLocker shares your name and date of birth from your government documents. We keep only that it was confirmed.",
  },
  hi: {
    title: "पुष्टि करें कि आप वयस्क हैं",
    lede: "आपका संपर्क पक्का हो गया। आपके बच्चे की जानकारी लेने से पहले हमें जानना है कि आप 18 साल या उससे ज़्यादा के हैं।",
    name: "आपका पूरा नाम",
    dob: "आपकी जन्मतिथि",
    dobHint: "हम जाँचते हैं कि आप 18 साल या उससे ज़्यादा के हैं, और तारीख़ सहेजते नहीं।",
    declare: "मैं उस बच्चे का माता-पिता या कानूनी अभिभावक हूँ जिसे मैं जोड़ने वाला/वाली हूँ, और ये जानकारियाँ सही हैं।",
    confirm: "पुष्टि करें और आगे बढ़ें",
    why: "हम यह क्यों पूछते हैं",
    dl: "DigiLocker से पुष्टि करें",
    dlLede: "DigiLocker आपके सरकारी दस्तावेज़ों से आपका नाम और जन्मतिथि साझा करता है। हम केवल यह रखते हैं कि पुष्टि हो गई।",
  },
};

export default async function ParentIdentify({ searchParams }: { searchParams: Promise<{ error?: string; lang?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  await parentPage(lang);
  const method = await loadParentMethod();
  if (method === "closed") redirect(link(lang, "/parent/start"));
  const c = COPY[lang];
  const error = lookup(IDENTIFY_ERRORS, q.error, lang);
  // After a refusal the name that was typed is still there; a first visit (no error) starts empty.
  const typed = q.error ? readTyped((await cookies()).get(TYPED_COOKIE)?.value) : {};
  // The date of birth boxes exist only for the declaration; with DigiLocker the message stands on its own.
  const dobError = method !== "digilocker" && (q.error === "invalid" || q.error === "not_adult") ? error : undefined;
  return (
    <PublicFrame lang={lang} path="/parent/identify">
      <MarginRow>
        <H1>{c.title}</H1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
        {error && !dobError ? <Say tone="hot" alert>{error}</Say> : null}
        {asksOffice(q.error) ? <AdmissionsLinks contact={admissionsContact()} /> : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        {method === "digilocker" ? (
          <form method="post" action="/api/v1/digilocker/start">
            <input type="hidden" name="lang" value={lang} />
            <input type="hidden" name="for" value="parent" />
            <p className="mb-3 text-lead text-mut">{c.dlLede}</p>
            <Button variant="primary" wide type="submit">
              {c.dl}
            </Button>
          </form>
        ) : (
          <form method="post" action="/api/v1/parent/identify">
            <input type="hidden" name="lang" value={lang} />
            <div className="grid gap-3.5">
              <Input name="name" label={c.name} autoComplete="name" maxLength={200} required defaultValue={typed.name} />
              <DobFields lang={lang} legend={c.dob} hint={c.dobHint} error={dobError} />
              <label className="flex min-h-11 items-start gap-3 py-2">
                <input type="checkbox" name="declaration" value="yes" required className="mt-0.5 size-6 flex-none accent-[var(--na-pri)]" />
                <span className="text-lead">{c.declare}</span>
              </label>
            </div>
            <Button variant="primary" wide className="mt-3.5" type="submit">
              {c.confirm}
            </Button>
          </form>
        )}
      </MarginRow>
    </PublicFrame>
  );
}
