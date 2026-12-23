import { ApiError } from "@newage/core/auth";
import { documentsRuntime } from "@newage/core/documents";
import { DIGILOCKER_TYPES, DOCUMENT_TYPES, type DocumentType } from "@newage/core/documents-client";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { baseConfig } from "../../../../lib/config";
import type { Wanted } from "../../../../lib/documents";
import { copy as documentsCopy } from "../../../../lib/documents-copy";
import type { Lang } from "../../../../lib/messages";
import { SelectField } from "../../../../lib/select-field";
import { digiLockerDocuments } from "../../../../lib/services";
import { api, requireSession } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Programme = { id: string; name: string; required: { type: DocumentType; for: Wanted["whom"] }[] };
type Settings = { digilocker_ref: string | null; programmes: Programme[] };
type Who = { kind: string; aal: string; roles?: string[] };

const WHOM = ["all", "nri_foreign", "if_applies"] as const;

type Copy = {
  title: string; sub: string; unfinished: string; finish: string; notYours: string; programmes: string; noProgrammes: string; nothing: string;
  group: Record<Wanted["whom"], string>; choice: Record<Wanted["whom"] | "no", string>; change: string; save: string; cancel: string;
  digilocker: string; state: string; noFiles: string; off: string; on: (names: string) => string; notConnected: string; ref: string; refHint: string; clear: string;
  done: Record<string, string>; errors: Record<string, string>;
};
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Documents",
    sub: "Which files each programme asks applicants for.",
    unfinished: "Your authenticator step is not finished. Changes are off until it is.",
    finish: "Finish the authenticator step",
    notYours: "Your roles do not include this page.",
    programmes: "Programmes",
    noProgrammes: "No programmes yet.",
    nothing: "Nothing is asked for yet.",
    group: { all: "Everyone", nri_foreign: "NRI and foreign applicants", if_applies: "If it applies" },
    choice: { no: "Not asked", all: "Everyone", nri_foreign: "NRI and foreign applicants only", if_applies: "If it applies" },
    change: "Change",
    save: "Save",
    cancel: "Cancel",
    digilocker: "DigiLocker",
    state: "Right now",
    noFiles: "Off. Applicants cannot send or fetch files on this server yet.",
    off: "Off. Applicants send their files themselves.",
    on: (names) => `On. Applicants can fetch these from DigiLocker: ${names}.`,
    notConnected: "An approval reference is recorded, but DigiLocker is not connected on this server, so applicants send their files themselves.",
    ref: "DigiLocker approval reference",
    refHint: "Only for a college that holds a DigiLocker partner approval. Leave empty otherwise.",
    clear: "Clear and turn it off",
    done: { saved: "Saved." },
    errors: {
      bad_input: "That was not saved. Choose one of the listed answers for each document.",
      too_long: "A reference can be up to 200 characters.",
      not_found: "That programme is no longer there.",
      forbidden: "You cannot do that. Finish your authenticator step, or ask another administrator.",
      failed: "That did not work. Try again in a few minutes.",
    },
  },
  hi: {
    title: "दस्तावेज़",
    sub: "हर कार्यक्रम आवेदकों से कौन सी फ़ाइलें माँगता है।",
    unfinished: "आपका ऑथेंटिकेटर सेट नहीं हुआ है। जब तक नहीं होता, बदलाव बंद हैं।",
    finish: "ऑथेंटिकेटर सेट करें",
    notYours: "आपकी भूमिकाओं में यह पेज शामिल नहीं है।",
    programmes: "कार्यक्रम",
    noProgrammes: "अभी कोई कार्यक्रम नहीं।",
    nothing: "अभी कुछ नहीं माँगा गया।",
    group: { all: "सभी", nri_foreign: "NRI और विदेशी आवेदक", if_applies: "अगर लागू हो" },
    choice: { no: "नहीं माँगा जाता", all: "सभी से", nri_foreign: "केवल NRI और विदेशी आवेदकों से", if_applies: "अगर लागू हो" },
    change: "बदलें",
    save: "सहेजें",
    cancel: "रद्द करें",
    digilocker: "DigiLocker से दस्तावेज़",
    state: "अभी की स्थिति",
    noFiles: "बंद। इस सर्वर पर आवेदक अभी फ़ाइलें न भेज सकते हैं, न ला सकते हैं।",
    off: "बंद। आवेदक अपनी फ़ाइलें खुद भेजते हैं।",
    on: (names) => `चालू। आवेदक इन्हें DigiLocker से ला सकते हैं: ${names}।`,
    notConnected: "मंज़ूरी का संदर्भ दर्ज है, पर इस सर्वर पर DigiLocker जुड़ा नहीं है, इसलिए आवेदक अपनी फ़ाइलें खुद भेजते हैं।",
    ref: "DigiLocker मंज़ूरी का संदर्भ",
    refHint: "केवल उस कॉलेज के लिए जिसके पास DigiLocker की पार्टनर मंज़ूरी हो। नहीं तो खाली छोड़ें।",
    clear: "हटाएँ और बंद करें",
    done: { saved: "सहेज लिया।" },
    errors: {
      bad_input: "यह सहेजा नहीं गया। हर दस्तावेज़ के लिए दिए गए विकल्पों में से एक चुनें।",
      too_long: "संदर्भ 200 अक्षरों तक का हो सकता है।",
      not_found: "वह कार्यक्रम अब मौजूद नहीं है।",
      forbidden: "आप यह नहीं कर सकते। अपना ऑथेंटिकेटर सेट करें, या किसी दूसरे एडमिन से कहें।",
      failed: "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।",
    },
  },
};

const ACTION = "/staff/setup/documents/action";

export default async function DocumentsSetup({ searchParams }: { searchParams: Promise<{ edit?: string; error?: string; done?: string }> }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const lang = staffLang(session);
  const c = COPY[lang];
  const names = documentsCopy(lang).names;
  const who = await api<Who>(session, "whoami");
  const roles = who.roles ?? [];
  const full = who.aal === "aal2";
  let s: Settings | null = null;
  if (full) {
    try {
      s = await api<Settings>(session, "document_settings");
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "42501") throw e;
    }
  }
  const done = q.done ? (c.done[q.done] ?? null) : null;
  const error = q.error ? (c.errors[q.error] ?? c.errors.failed) : null;
  const status = error || done ? (
    <p role="status" className="text-lead">
      <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
    </p>
  ) : null;
  // An error about one programme is said inside its open form, where the address scrolls to.
  const openId = s?.programmes.find((p) => p.id === q.edit)?.id;

  const programmeForm = (p: Programme) => (
    <form id="edit" method="post" action={ACTION} className="grid gap-3.5 py-3 lg:max-w-xl">
      {status}
      <input type="hidden" name="kind" value="required" />
      <input type="hidden" name="programme_id" value={p.id} />
      {DOCUMENT_TYPES.map((t) => (
        <SelectField key={t} name={`for_${t}`} label={names[t]} defaultValue={p.required.find((r) => r.type === t)?.for ?? "no"}>
          {(["no", "all", "nri_foreign", "if_applies"] as const).map((v) => (
            <option key={v} value={v}>
              {c.choice[v]}
            </option>
          ))}
        </SelectField>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" type="submit">
          {c.save}
        </Button>
        <Button variant="quiet" asChild>
          <a href="/staff/setup/documents">{c.cancel}</a>
        </Button>
      </div>
    </form>
  );

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/documents" title={c.title} wide>
      <PageHeader title={c.title} sub={c.sub} hideTitleOnPhone />
      {!full ? (
        <MarginRow columnClassName="pt-1">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c.unfinished}</StatusText>
          </p>
          <p>
            <Button variant="quiet" asChild>
              <a href="/staff/mfa">{c.finish}</a>
            </Button>
          </p>
        </MarginRow>
      ) : !s ? (
        <MarginRow columnClassName="pt-1">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c.notYours}</StatusText>
          </p>
        </MarginRow>
      ) : (
        <>
          {status && !openId ? <MarginRow columnClassName="pt-1">{status}</MarginRow> : null}
          <MarginHeading count={s.programmes.length}>{c.programmes}</MarginHeading>
          {s.programmes.length === 0 ? (
            <MarginRow columnClassName="py-2">
              <p className="text-lead text-mut">{c.noProgrammes}</p>
            </MarginRow>
          ) : (
            <ul>
              {s.programmes.map((p) => (
                <li key={p.id}>
                  <MarginRow columnClassName="border-t border-rule py-2">
                    <p className="text-lead font-semibold">{p.name}</p>
                    {p.required.length === 0 ? <p className="text-body text-mut">{c.nothing}</p> : null}
                    {WHOM.map((whom) => {
                      const asked = p.required.filter((r) => r.for === whom);
                      return asked.length ? (
                        <p key={whom} className="text-body">
                          {`${c.group[whom]}: ${asked.map((r) => names[r.type]).join(", ")}`}
                        </p>
                      ) : null;
                    })}
                    {openId === p.id ? (
                      programmeForm(p)
                    ) : (
                      <Button variant="quiet" asChild>
                        <a href={`/staff/setup/documents?edit=${p.id}#edit`} aria-label={`${c.change}: ${p.name}`}>
                          {c.change}
                        </a>
                      </Button>
                    )}
                  </MarginRow>
                </li>
              ))}
            </ul>
          )}

          <MarginHeading>{c.digilocker}</MarginHeading>
          <MarginRow columnClassName="border-t border-rule py-2">
            <p className="mb-3 text-lead" data-testid="digilocker-state">
              <b className="font-semibold">{c.state}: </b>
              {!documentsRuntime(process.env) ? (
                <StatusText tone="warn">{c.noFiles}</StatusText>
              ) : !s.digilocker_ref ? (
                <StatusText tone="muted">{c.off}</StatusText>
              ) : digiLockerDocuments(baseConfig()) ? (
                <StatusText tone="ok">{c.on(DIGILOCKER_TYPES.map((t) => names[t]).join(", "))}</StatusText>
              ) : (
                <StatusText tone="warn">{c.notConnected}</StatusText>
              )}
            </p>
            <form method="post" action={ACTION} className="grid max-w-xl gap-3.5" data-testid="digilocker-form">
              <input type="hidden" name="kind" value="digilocker" />
              <Input name="ref" label={c.ref} hint={c.refHint} defaultValue={s.digilocker_ref ?? ""} maxLength={200} autoComplete="off" />
              <div className="flex flex-wrap gap-3">
                <Button variant="primary" type="submit">
                  {c.save}
                </Button>
              </div>
            </form>
            {s.digilocker_ref ? (
              <form method="post" action={ACTION} className="mt-3">
                <input type="hidden" name="kind" value="clear" />
                <Button variant="secondary" type="submit">
                  {c.clear}
                </Button>
              </form>
            ) : null}
          </MarginRow>
        </>
      )}
    </StaffFrame>
  );
}
