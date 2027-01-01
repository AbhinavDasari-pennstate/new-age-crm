import { ApiError } from "@newage/core/auth";
import { feeLines, formatDate, formatDateShort, scholarshipLines, subjectLines, type Lang } from "@newage/core/enquiry-client";
import { cookies } from "next/headers";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { baseConfig } from "../../../lib/config";
import { SelectField } from "../../../lib/select-field";
import { api, requireSession, nowSeconds } from "../../../lib/session-server";
import { SETUP_COOKIE } from "../../../lib/setup-actions";
import { openValue } from "../../../lib/signed";
import { copy } from "../../../lib/leads-copy";
import { mtext } from "../../../lib/myday-copy";
import { ctext } from "../../../lib/compliance-copy";
import { ftext } from "../../../lib/forms-copy";
import { canOpenForms, canOpenNba, canOpenStages, StaffFrame, staffLang } from "../../../lib/staff-frame";
import { TextareaField } from "../../../lib/textarea-field";

export const dynamic = "force-dynamic";

type Prog = {
  id: string; slug: string | null; name: string; name_hi: string | null; level: string; duration_months: number | null;
  summary: { en?: string; hi?: string }; fees: Parameters<typeof feeLines>[0]; scholarships: Parameters<typeof scholarshipLines>[0];
  eligibility_rule: { qualification?: { en: string; hi: string }; min_percent?: number; subjects?: Parameters<typeof subjectLines>[0] };
  entrance_basis: string | null; entrance_basis_hi: string | null; prospectus_file: string | null; listed: boolean;
};
type Intake = { id: string; academic_year: string; opens_on: string | null; closes_on: string | null };

type Copy = {
  title: string; sub: string; parentLink: string; documentsLink: string; feesLink: string; unfinished: string; notYours: string; programmes: string; intakes: string; add: string; addIntake: string; newProgramme: string; newIntake: string; rangeTo: (from: string, to: string) => string; edit: string; listed: string; hidden: string; none: string;
  done: Record<string, string>; errors: Record<string, string>; line: (n: number) => string;
  f: Record<"name" | "name_hi" | "slug" | "slugHint" | "level" | "months" | "summary_en" | "summary_hi" | "entrance" | "entrance_hi" | "prospectus" | "prospectusHint" | "listed" | "listedHint" | "fees" | "feesHint" | "scholarships" | "scholarshipsHint" | "requirements" | "requirementsLink" | "qualification_en" | "qualification_hi" | "min_percent" | "subjects" | "subjectsHint" | "ruleTitle" | "year" | "opens" | "closes" | "save" | "cancel", string>;
};
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Programmes and Intakes",
    sub: "What the public pages show. A programme is shown only when it is ticked as listed.",
    parentLink: "Parent-led enquiries",
    documentsLink: "Documents",
    feesLink: "Fees",
    unfinished: "Your authenticator step is not finished. Changes are off until it is.",
    notYours: "Your roles do not include this page.",
    programmes: "Programmes",
    intakes: "Intakes",
    add: "Add a programme",
    addIntake: "Add an intake",
    newProgramme: "New programme",
    newIntake: "New intake",
    rangeTo: (from, to) => `${from} to ${to}`,
    edit: "Change",
    listed: "Listed",
    hidden: "Not listed",
    none: "None yet.",
    done: { programme: "Programme saved.", intake: "Intake saved." },
    errors: {
      bad_input: "Check the form: a name, a level and numbers where numbers are asked for.",
      fees: "One fee line is not in the right form.",
      scholarships: "One scholarship line is not in the right form.",
      subjects: "One subject line is not in the right form.",
      entrance: "Write how admission is decided in both languages, or leave both empty.",
      eligibility: "An eligibility rule needs the qualification in both languages and a minimum percent between 0 and 100, or all of it left empty.",
      dates: "An intake cannot close before it opens.",
      forbidden: "You cannot do that. Finish your authenticator step, or ask an administrator.",
      duplicate: "Another programme already has that address name.",
      check: "A listed programme needs an address name, a Hindi name and a summary in both languages. Check the address name and the file name too.",
      failed: "That did not save. Try again in a few minutes.",
    },
    line: (n) => `Line ${n}.`,
    f: {
      name: "Name in English", name_hi: "Name in Hindi", slug: "Address name", slugHint: "Lowercase letters, digits and dashes, for example bsc-physics. It becomes the page address.", level: "Level", months: "Duration in months",
      summary_en: "Summary in English", summary_hi: "Summary in Hindi", entrance: "How admission is decided, in English", entrance_hi: "How admission is decided, in Hindi", prospectus: "Prospectus file name", prospectusHint: "The PDF in the prospectus folder, for example bsc-physics.pdf.",
      listed: "Show this programme on the public pages", listedHint: "Needs an address name, a Hindi name and a summary in both languages.",
      fees: "Fees", feesHint: "One per line: English label | Hindi label | amount | year, semester or once", scholarships: "Scholarships", scholarshipsHint: "One per line: name in English | name in Hindi | detail in English | detail in Hindi",
      requirements: "The documents a programme asks for are chosen in Setup, Documents.", requirementsLink: "Choose the documents", qualification_en: "Qualification asked for, in English", qualification_hi: "Qualification asked for, in Hindi", min_percent: "Minimum overall percent",
      subjects: "Subject minimums", subjectsHint: "One per line: subject in English | subject in Hindi | minimum percent", ruleTitle: "Eligibility rule", year: "Academic year, for example 2027-28", opens: "Applications open on", closes: "Applications close on", save: "Save", cancel: "Cancel",
    },
  },
  hi: {
    title: "कार्यक्रम और सत्र",
    sub: "सार्वजनिक पेजों पर जो दिखता है। कार्यक्रम तभी दिखता है जब उसे सूचीबद्ध पर टिक किया जाए।",
    parentLink: "अभिभावक की ओर से पूछताछ",
    documentsLink: "दस्तावेज़",
    feesLink: "फ़ीस",
    unfinished: "आपका ऑथेंटिकेटर सेट नहीं हुआ है। जब तक नहीं होता, बदलाव बंद हैं।",
    notYours: "आपकी भूमिकाओं में यह पेज शामिल नहीं है।",
    programmes: "कार्यक्रम",
    intakes: "सत्र",
    add: "कार्यक्रम जोड़ें",
    addIntake: "सत्र जोड़ें",
    newProgramme: "नया कार्यक्रम",
    newIntake: "नया सत्र",
    rangeTo: (from, to) => `${from} से ${to} तक`,
    edit: "बदलें",
    listed: "सूचीबद्ध",
    hidden: "सूचीबद्ध नहीं",
    none: "अभी कोई नहीं।",
    done: { programme: "कार्यक्रम सहेजा गया।", intake: "सत्र सहेजा गया।" },
    errors: {
      bad_input: "फ़ॉर्म जाँचें: नाम, स्तर, और जहाँ संख्या माँगी है वहाँ संख्या।",
      fees: "फ़ीस की एक पंक्ति सही रूप में नहीं है।",
      scholarships: "छात्रवृत्ति की एक पंक्ति सही रूप में नहीं है।",
      subjects: "विषय की एक पंक्ति सही रूप में नहीं है।",
      entrance: "प्रवेश कैसे तय होता है, यह दोनों भाषाओं में लिखें, या दोनों खाली छोड़ें।",
      eligibility: "पात्रता नियम में दोनों भाषाओं में योग्यता और 0 से 100 के बीच न्यूनतम प्रतिशत चाहिए, या सब खाली छोड़ें।",
      dates: "सत्र अपने शुरू होने से पहले बंद नहीं हो सकता।",
      forbidden: "आप यह नहीं कर सकते। अपना ऑथेंटिकेटर सेट करें, या किसी एडमिन से कहें।",
      duplicate: "किसी दूसरे कार्यक्रम का यही पता-नाम पहले से है।",
      check: "सूचीबद्ध कार्यक्रम के लिए पता-नाम, हिन्दी नाम और दोनों भाषाओं में सारांश चाहिए। पता-नाम और फ़ाइल का नाम भी जाँचें।",
      failed: "यह सहेजा नहीं गया। कुछ मिनट बाद दोबारा कोशिश करें।",
    },
    line: (n) => `पंक्ति ${n}।`,
    f: {
      name: "अंग्रेज़ी में नाम", name_hi: "हिन्दी में नाम", slug: "पता-नाम", slugHint: "छोटे अंग्रेज़ी अक्षर, अंक और डैश, जैसे bsc-physics। यही पेज का पता बनता है।", level: "स्तर", months: "अवधि (महीनों में)",
      summary_en: "अंग्रेज़ी में सारांश", summary_hi: "हिन्दी में सारांश", entrance: "प्रवेश कैसे तय होता है, अंग्रेज़ी में", entrance_hi: "प्रवेश कैसे तय होता है, हिन्दी में", prospectus: "प्रॉस्पेक्टस फ़ाइल का नाम", prospectusHint: "प्रॉस्पेक्टस फ़ोल्डर की PDF, जैसे bsc-physics.pdf।",
      listed: "इस कार्यक्रम को सार्वजनिक पेजों पर दिखाएँ", listedHint: "इसके लिए पता-नाम, हिन्दी नाम और दोनों भाषाओं में सारांश चाहिए।",
      fees: "फ़ीस", feesHint: "हर पंक्ति में एक: अंग्रेज़ी नाम | हिन्दी नाम | राशि | year, semester या once", scholarships: "छात्रवृत्तियाँ", scholarshipsHint: "हर पंक्ति में एक: अंग्रेज़ी नाम | हिन्दी नाम | अंग्रेज़ी विवरण | हिन्दी विवरण",
      requirements: "कार्यक्रम कौन से दस्तावेज़ माँगता है, यह सेटअप के दस्तावेज़ पेज में चुना जाता है।", requirementsLink: "दस्तावेज़ चुनें", qualification_en: "माँगी गई योग्यता, अंग्रेज़ी में", qualification_hi: "माँगी गई योग्यता, हिन्दी में", min_percent: "न्यूनतम कुल प्रतिशत",
      subjects: "विषयों के न्यूनतम अंक", subjectsHint: "हर पंक्ति में एक: विषय अंग्रेज़ी में | विषय हिन्दी में | न्यूनतम प्रतिशत", ruleTitle: "पात्रता नियम", year: "शैक्षणिक वर्ष, जैसे 2027-28", opens: "आवेदन शुरू होने की तिथि", closes: "आवेदन की अंतिम तिथि", save: "सहेजें", cancel: "रद्द करें",
    },
  },
};

type Search = Promise<{ edit?: string; error?: string; line?: string; done?: string }>;
const text = (v: unknown): string => (typeof v === "string" ? v : "");

export default async function Setup({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const lang = staffLang(session);
  const c = COPY[lang];
  const who = await api<{ kind: string; aal: string; roles?: string[] }>(session, "whoami");
  const roles = who.roles ?? [];
  let loaded: [Prog[], Intake[]];
  try {
    loaded = await Promise.all([api<Prog[]>(session, "list_programmes"), api<Intake[]>(session, "list_intakes")]);
  } catch (e) {
    if (e instanceof ApiError && e.code === "42501") {
      return (
        <StaffFrame session={session} roles={roles} current="/staff/setup" title={c.title}>
          <PageHeader title={c.title} hideTitleOnPhone />
          <MarginRow columnClassName="pt-2">
            <p role="status" className="text-lead">
              <StatusText tone="warn">{c.notYours}</StatusText>
            </p>
          </MarginRow>
        </StaffFrame>
      );
    }
    throw e;
  }
  const [programmes, intakes] = loaded;
  const full = who.aal === "aal2";
  const typed = q.error ? openValue<Record<string, string>>((await cookies()).get(SETUP_COOKIE)?.value, baseConfig().sessionSecret, "setup", nowSeconds()) : null;
  const done = q.done ? (c.done[q.done] ?? null) : null;
  const error = q.error ? `${c.errors[q.error] ?? c.errors.failed} ${q.line && /^\d{1,4}$/.test(q.line) ? c.line(Number(q.line)) : ""}`.trim() : null;
  const editing = q.edit ?? "";

  const progForm = (p: Prog | null) => {
    const v = (k: string, fallback: string): string => (typed && editing === (p?.id ?? "new") ? text(typed[k]) : fallback);
    const rule = p?.eligibility_rule ?? {};
    return (
      <form id="edit" method="post" action="/staff/setup/action" className="grid gap-3.5 py-3 lg:max-w-xl">
        {p ? null : <h2 className="font-serif text-section font-semibold text-pri">{c.newProgramme}</h2>}
        <input type="hidden" name="kind" value="programme" />
        <input type="hidden" name="id" value={p?.id ?? ""} />
        <Input name="name" label={c.f.name} defaultValue={v("name", p?.name ?? "")} required maxLength={200} />
        <Input name="name_hi" label={c.f.name_hi} defaultValue={v("name_hi", p?.name_hi ?? "")} maxLength={200} lang="hi" />
        <Input name="slug" label={c.f.slug} hint={c.f.slugHint} defaultValue={v("slug", p?.slug ?? "")} maxLength={63} />
        <SelectField name="level" label={c.f.level} defaultValue={v("level", p?.level ?? "UG")}>
          {["UG", "PG", "PhD", "Diploma"].map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </SelectField>
        <Input name="duration_months" label={c.f.months} inputMode="numeric" defaultValue={v("duration_months", p?.duration_months ? String(p.duration_months) : "")} maxLength={3} />
        <TextareaField name="summary_en" label={c.f.summary_en} defaultValue={v("summary_en", p?.summary.en ?? "")} />
        <TextareaField name="summary_hi" label={c.f.summary_hi} defaultValue={v("summary_hi", p?.summary.hi ?? "")} lang="hi" />
        <Input name="entrance_basis" label={c.f.entrance} defaultValue={v("entrance_basis", p?.entrance_basis ?? "")} maxLength={300} />
        <Input name="entrance_basis_hi" label={c.f.entrance_hi} defaultValue={v("entrance_basis_hi", p?.entrance_basis_hi ?? "")} maxLength={300} lang="hi" />
        <TextareaField name="fees" label={c.f.fees} hint={c.f.feesHint} defaultValue={v("fees", feeLines(p?.fees ?? []))} />
        <TextareaField name="scholarships" label={c.f.scholarships} hint={c.f.scholarshipsHint} defaultValue={v("scholarships", scholarshipLines(p?.scholarships ?? []))} />
        <p className="text-body text-mut">
          {c.f.requirements}
          {/* A new programme has no row there until it is saved, so it gets the list's page and no more. */}
          <a href={p ? `/staff/setup/documents?edit=${p.id}#edit` : "/staff/setup/documents"} className="flex min-h-11 w-fit items-center font-semibold text-pri underline underline-offset-4">
            {c.f.requirementsLink}
          </a>
        </p>
        <h3 className="font-serif text-name font-semibold text-pri">{c.f.ruleTitle}</h3>
        <Input name="qualification_en" label={c.f.qualification_en} defaultValue={v("qualification_en", rule.qualification?.en ?? "")} maxLength={200} />
        <Input name="qualification_hi" label={c.f.qualification_hi} defaultValue={v("qualification_hi", rule.qualification?.hi ?? "")} maxLength={200} lang="hi" />
        <Input name="min_percent" label={c.f.min_percent} inputMode="decimal" defaultValue={v("min_percent", rule.min_percent !== undefined ? String(rule.min_percent) : "")} maxLength={6} />
        <TextareaField name="subjects" label={c.f.subjects} hint={c.f.subjectsHint} defaultValue={v("subjects", subjectLines(rule.subjects ?? []))} />
        <Input name="prospectus_file" label={c.f.prospectus} hint={c.f.prospectusHint} defaultValue={v("prospectus_file", p?.prospectus_file ?? "")} maxLength={90} />
        <label className="flex min-h-11 items-start gap-3 py-1">
          <input type="checkbox" name="listed" defaultChecked={typed && editing === (p?.id ?? "new") ? typed.listed === "on" : (p?.listed ?? false)} className="mt-0.5 size-6 flex-none accent-[var(--na-pri)]" />
          <span className="text-lead">
            <b className="font-semibold">{c.f.listed}</b>
            <br />
            <span className="text-body text-mut">{c.f.listedHint}</span>
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" type="submit">
            {c.f.save}
          </Button>
          <Button variant="quiet" asChild>
            <a href="/staff/setup">{c.f.cancel}</a>
          </Button>
        </div>
      </form>
    );
  };
  const intakeForm = (i: Intake | null) => {
    const key = `intake-${i?.id ?? "new"}`;
    const v = (k: string, fallback: string): string => (typed && editing === key ? text(typed[k]) : fallback);
    return (
      <form id="edit" method="post" action="/staff/setup/action" className="grid gap-3.5 py-3 lg:max-w-xl">
        {i ? null : <h2 className="font-serif text-section font-semibold text-pri">{c.newIntake}</h2>}
        <input type="hidden" name="kind" value="intake" />
        <input type="hidden" name="id" value={i?.id ?? ""} />
        <Input name="academic_year" label={c.f.year} defaultValue={v("academic_year", i?.academic_year ?? "")} required maxLength={20} />
        <Input name="opens_on" type="date" label={c.f.opens} defaultValue={v("opens_on", i?.opens_on ?? "")} />
        <Input name="closes_on" type="date" label={c.f.closes} defaultValue={v("closes_on", i?.closes_on ?? "")} />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" type="submit">
            {c.f.save}
          </Button>
          <Button variant="quiet" asChild>
            <a href="/staff/setup">{c.f.cancel}</a>
          </Button>
        </div>
      </form>
    );
  };
  const edit = (href: string, name: string) => (
    <Button variant="quiet" asChild>
      <a href={href} aria-label={`${c.edit}: ${name}`}>
        {c.edit}
      </a>
    </Button>
  );

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup" title={c.title} wide>
      <PageHeader title={c.title} sub={c.sub} hideTitleOnPhone />
      <MarginRow columnClassName="pt-1">
        <nav className="flex flex-col">
          {canOpenForms(roles) ? (
            <a href="/staff/setup/forms" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{ftext(lang, "navForms")}</a>
          ) : null}
          {canOpenStages(roles) ? (
            <>
              <a href="/staff/setup/stages" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{copy(lang)("setupStagesLink")}</a>
              <a href="/staff/setup/templates" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{copy(lang)("setupTemplatesLink")}</a>
            </>
          ) : null}
          {canOpenNba(roles) ? (
            <a href="/staff/setup/next-best-action" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{mtext(lang, "navNba")}</a>
          ) : null}
          <a href="/staff/setup/parent-path" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{c.parentLink}</a>
          <a href="/staff/setup/documents" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{c.documentsLink}</a>
          <a href="/staff/setup/fees" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{c.feesLink}</a>
          <a href="/staff/setup/onboarding" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{ctext(lang, "navOnboarding")}</a>
        </nav>
      </MarginRow>
      {error || done || !full ? (
        <MarginRow columnClassName="pt-1">
          {error || done ? (
            <p role="status" className="text-lead">
              <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
            </p>
          ) : null}
          {!full ? (
            <p role="status" className="text-lead">
              <StatusText tone="warn">{c.unfinished}</StatusText>
            </p>
          ) : null}
        </MarginRow>
      ) : null}

      <MarginHeading count={programmes.length}>{c.programmes}</MarginHeading>
      {programmes.length === 0 ? (
        <MarginRow columnClassName="py-2">
          <p className="text-lead text-mut">{c.none}</p>
        </MarginRow>
      ) : (
        <ul>
          {programmes.map((p) => (
            <li key={p.id}>
              <MarginRow margin={<span className="hidden md:inline"><MarginNote strong={p.listed ? c.listed : c.hidden} /></span>} marginClassName="pt-[9px]" columnClassName="border-t border-rule py-2">
                <p className="text-lead font-semibold">{p.name}</p>
                <p className="text-small text-mut">
                  {[p.level, p.slug, p.listed ? c.listed : c.hidden].filter(Boolean).join(", ")}
                </p>
                {full && editing !== p.id ? edit(`/staff/setup?edit=${p.id}`, p.name) : null}
                {full && editing === p.id ? progForm(p) : null}
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <MarginRow columnClassName="py-2">
          {editing === "new" ? progForm(null) : (
            <Button variant="secondary" asChild>
              <a href="/staff/setup?edit=new#edit">{c.add}</a>
            </Button>
          )}
        </MarginRow>
      ) : null}

      {/* The application forms page links here when no intake is open. */}
      <div id="intakes">
        <MarginHeading count={intakes.length}>{c.intakes}</MarginHeading>
      </div>
      {intakes.length === 0 ? (
        <MarginRow columnClassName="py-2">
          <p className="text-lead text-mut">{c.none}</p>
        </MarginRow>
      ) : (
        <ul>
          {intakes.map((i) => (
            <li key={i.id}>
              <MarginRow margin={i.closes_on ? <MarginNote strong={formatDate(i.closes_on, lang).replace(/ \d{4}$/, "")} short={formatDateShort(i.closes_on, lang)} /> : null} marginClassName="pt-[9px]" columnClassName="border-t border-rule py-2">
                <p className="text-lead font-semibold">{i.academic_year}</p>
                <p className="text-small text-mut">{i.opens_on && i.closes_on ? c.rangeTo(formatDate(i.opens_on, lang), formatDate(i.closes_on, lang)) : formatDate(i.opens_on ?? i.closes_on ?? "", lang)}</p>
                {full && editing !== `intake-${i.id}` ? edit(`/staff/setup?edit=intake-${i.id}`, i.academic_year) : null}
                {full && editing === `intake-${i.id}` ? intakeForm(i) : null}
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <MarginRow columnClassName="py-2">
          {editing === "intake-new" ? intakeForm(null) : (
            <Button variant="secondary" asChild>
              <a href="/staff/setup?edit=intake-new#edit">{c.addIntake}</a>
            </Button>
          )}
        </MarginRow>
      ) : null}
    </StaffFrame>
  );
}
