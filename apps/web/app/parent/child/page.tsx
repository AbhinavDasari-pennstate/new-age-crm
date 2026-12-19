import { redirect } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { parseLang, type Lang } from "../../../lib/messages";
import { admissionsContact } from "../../../lib/config";
import { AdmissionsLinks, DobFields, H1, Say } from "../../../lib/page-bits";
import { asksOffice, CHILD_ERRORS, lookup } from "../../../lib/parent-copy";
import { parentPage } from "../../../lib/parent-page";
import { loadCatalogue, UNAVAILABLE } from "../../../lib/public-data";
import { link, PublicFrame } from "../../../lib/public-frame";
import { SelectField } from "../../../lib/select-field";
import { STATES } from "../../../lib/states";

export const dynamic = "force-dynamic";

type Copy = { title: string; lede: string; first: string; last: string; lastHint: string; dob: string; dobHint: string; state: string; stateChoose: string; programme: string; programmeNone: string; phone: string; phoneHint: string; add: string };
const COPY: Record<Lang, Copy> = {
  en: {
    title: "About your child",
    lede: "You have agreed. These are the details we keep for your child's enquiry. The college contacts you, at the contact you confirmed.",
    first: "Your child's first name",
    last: "Your child's last name",
    lastHint: "Optional",
    dob: "Your child's date of birth",
    dobHint: "We check that your child is under 18.",
    state: "Your state",
    stateChoose: "Choose your state",
    programme: "The programme your child is interested in",
    programmeNone: "Not sure yet",
    phone: "Your child's own mobile number",
    phoneHint: "You agreed that the college may contact your child directly, so we need this number.",
    add: "Add my child",
  },
  hi: {
    title: "आपके बच्चे के बारे में",
    lede: "आप सहमत हो चुके हैं। आपके बच्चे की पूछताछ के लिए हम यही जानकारी रखते हैं। कॉलेज आपके पुष्ट किए हुए संपर्क पर आपसे बात करेगा।",
    first: "आपके बच्चे का पहला नाम",
    last: "आपके बच्चे का उपनाम",
    lastHint: "वैकल्पिक",
    dob: "आपके बच्चे की जन्मतिथि",
    dobHint: "हम जाँचते हैं कि आपका बच्चा 18 साल से कम का है।",
    state: "आपका राज्य",
    stateChoose: "अपना राज्य चुनें",
    programme: "जिस कार्यक्रम में आपके बच्चे की रुचि है",
    programmeNone: "अभी पक्का नहीं",
    phone: "आपके बच्चे का अपना मोबाइल नंबर",
    phoneHint: "आपने सहमति दी है कि कॉलेज आपके बच्चे से सीधे संपर्क कर सकता है, इसलिए हमें यह नंबर चाहिए।",
    add: "मेरे बच्चे को जोड़ें",
  },
};

export default async function ParentChild({ searchParams }: { searchParams: Promise<{ error?: string; lang?: string; programme?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const { consent } = await parentPage(lang, { verified: true });
  const kept = await consent();
  if (!kept) redirect(link(lang, "/parent/consent"));
  const data = await loadCatalogue();
  const c = COPY[lang];
  if (!data) {
    return (
      <PublicFrame lang={lang} path="/parent/child">
        <MarginRow columnClassName="pt-3">
          <Say tone="warn" alert>{UNAVAILABLE[lang]}</Say>
        </MarginRow>
      </PublicFrame>
    );
  }
  const t = kept.typed;
  const [day, month, year] = (t?.dob ?? "").split("-");
  const error = lookup(CHILD_ERRORS, q.error, lang);
  const field = q.error === "invalid_name" ? "first" : q.error === "invalid_state" ? "state" : q.error === "child_phone" ? "phone" : q.error === "bad_dob" || q.error === "child_is_adult" ? "dob" : null;
  const wantsPhone = kept.purposes.includes("contact_child_directly");
  return (
    <PublicFrame lang={lang} path="/parent/child">
      <MarginRow>
        <H1>{c.title}</H1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
        {error && !field ? <Say tone="hot" alert>{error}</Say> : null}
        {asksOffice(q.error) ? <AdmissionsLinks contact={admissionsContact()} /> : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        <form method="post" action="/api/v1/parent/child">
          <input type="hidden" name="lang" value={lang} />
          <div className="grid gap-3.5">
            <Input name="first_name" label={c.first} autoComplete="off" defaultValue={t?.firstName} maxLength={100} required error={field === "first" ? error : undefined} autoFocus={field === "first"} />
            <Input name="last_name" label={c.last} hint={c.lastHint} autoComplete="off" defaultValue={t?.lastName} maxLength={100} />
            <DobFields lang={lang} legend={c.dob} hint={c.dobHint} error={field === "dob" ? error : undefined} defaults={{ day, month, year }} />
            <SelectField name="state" label={c.state} defaultValue={t?.state ?? ""} required autoComplete="address-level1" error={field === "state" ? error : undefined} autoFocus={field === "state"}>
              <option value="">{c.stateChoose}</option>
              {STATES.map((s) => (
                <option key={s[0]} value={s[0]}>
                  {lang === "hi" ? s[1] : s[0]}
                </option>
              ))}
            </SelectField>
            <SelectField name="programme" label={c.programme} defaultValue={t?.programmeId ?? data.programmes.find((p) => p.slug === q.programme)?.id ?? ""}>
              <option value="">{c.programmeNone}</option>
              {data.programmes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name[lang]}
                </option>
              ))}
            </SelectField>
            {wantsPhone ? <Input name="child_phone" label={c.phone} hint={c.phoneHint} inputMode="tel" autoComplete="off" defaultValue={t?.childPhone} maxLength={20} required error={field === "phone" ? error : undefined} autoFocus={field === "phone"} /> : null}
          </div>
          <Button variant="primary" wide className="mt-3.5" type="submit">
            {c.add}
          </Button>
        </form>
      </MarginRow>
    </PublicFrame>
  );
}
