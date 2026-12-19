import { ApiError } from "@newage/core/auth";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { baseConfig } from "../../../../lib/config";
import type { Lang } from "../../../../lib/messages";
import { digiLocker } from "../../../../lib/services";
import { api, requireSession } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Settings = { signoff_ref: string | null; digilocker_ref: string | null; set_at: string | null; open: boolean; method: string | null };
type Who = { kind: string; aal: string; roles?: string[] };

const COPY = {
  en: {
    title: "Parent-led enquiries",
    sub: "Whether a parent can start an enquiry for a child under 18.",
    unfinished: "Your authenticator step is not finished. Changes are off until it is.",
    finish: "Finish the authenticator step",
    notYours: "Your roles do not include this page.",
    state: "Right now",
    closed: "Closed. Parents who open the link are given the admissions office to call or write to. Nothing about a child can be taken.",
    openInterim: "Open, with a declaration (name and date of birth) to show a parent is an adult.",
    openDl: "Open, with DigiLocker to show a parent is an adult.",
    openDlOff: "Open, with a declaration (name and date of birth) to show a parent is an adult. A DigiLocker reference is recorded, but DigiLocker is not connected on this server, so parents are asked for the declaration.",
    signoff: "Sign-off reference",
    signoffHint: "The reference of your lawyer's written sign-off for taking a parent's consent for a child. The path stays closed until this is recorded.",
    dl: "DigiLocker approval reference",
    dlHint: "Only when the college holds a DigiLocker partner approval. Leave empty otherwise: the declaration is used, and DigiLocker is off.",
    save: "Save",
    clear: "Clear and close the path",
    done: { saved: "Saved." } as Record<string, string>,
    errors: {
      sign_off_required: "A DigiLocker reference needs the sign-off reference too.",
      forbidden: "You cannot do that. Finish your authenticator step, or ask another administrator.",
      bad_input: "A reference can be up to 200 characters.",
      failed: "That did not work. Try again in a few minutes.",
    } as Record<string, string>,
  },
  hi: {
    title: "अभिभावक की ओर से पूछताछ",
    sub: "क्या कोई अभिभावक 18 साल से कम के बच्चे के लिए पूछताछ शुरू कर सकता है।",
    unfinished: "आपका ऑथेंटिकेटर सेट नहीं हुआ है। जब तक नहीं होता, बदलाव बंद हैं।",
    finish: "ऑथेंटिकेटर सेट करें",
    notYours: "आपकी भूमिकाओं में यह पेज शामिल नहीं है।",
    state: "अभी की स्थिति",
    closed: "बंद। लिंक खोलने वाले अभिभावक को प्रवेश कार्यालय का फ़ोन या ईमेल दिया जाता है। बच्चे की कोई जानकारी नहीं ली जा सकती।",
    openInterim: "खुला, अभिभावक के वयस्क होने के प्रमाण के लिए घोषणा (नाम और जन्मतिथि) के साथ।",
    openDl: "खुला, अभिभावक के वयस्क होने के प्रमाण के लिए DigiLocker के साथ।",
    openDlOff: "खुला, अभिभावक के वयस्क होने के प्रमाण के लिए घोषणा (नाम और जन्मतिथि) के साथ। DigiLocker का संदर्भ दर्ज है, पर इस सर्वर पर DigiLocker जुड़ा नहीं है, इसलिए अभिभावक से घोषणा माँगी जाती है।",
    signoff: "वकील की मंज़ूरी का संदर्भ",
    signoffHint: "बच्चे के लिए अभिभावक की सहमति लेने पर आपके वकील की लिखित मंज़ूरी का संदर्भ। यह दर्ज होने तक रास्ता बंद रहता है।",
    dl: "DigiLocker मंज़ूरी का संदर्भ",
    dlHint: "केवल तब जब कॉलेज के पास DigiLocker की पार्टनर मंज़ूरी हो। नहीं तो खाली छोड़ें: घोषणा का उपयोग होगा, और DigiLocker बंद रहेगा।",
    save: "सहेजें",
    clear: "हटाएँ और रास्ता बंद करें",
    done: { saved: "सहेज लिया।" } as Record<string, string>,
    errors: {
      sign_off_required: "DigiLocker का संदर्भ देने के लिए वकील की मंज़ूरी का संदर्भ भी चाहिए।",
      forbidden: "आप यह नहीं कर सकते। अपना ऑथेंटिकेटर सेट करें, या किसी दूसरे एडमिन से कहें।",
      bad_input: "संदर्भ 200 अक्षरों तक का हो सकता है।",
      failed: "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।",
    } as Record<string, string>,
  },
} satisfies Record<Lang, unknown>;

export default async function ParentPathSetup({ searchParams }: { searchParams: Promise<{ error?: string; done?: string }> }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const lang = staffLang(session);
  const c = COPY[lang];
  const who = await api<Who>(session, "whoami");
  const roles = who.roles ?? [];
  const full = who.aal === "aal2";
  let s: Settings | null = null;
  let denied = false;
  if (full) {
    try {
      s = await api<Settings>(session, "parent_path_settings");
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "42501") throw e;
      denied = true;
    }
  }
  const done = q.done ? (c.done[q.done] ?? null) : null;
  const error = q.error ? (c.errors[q.error] ?? c.errors.failed) : null;
  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/parent-path" title={c.title} wide>
      <PageHeader title={c.title} sub={c.sub} hideTitleOnPhone />
      <MarginRow columnClassName="pt-1">
        {error || done ? (
          <p role="status" className="mb-2 text-lead">
            <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
          </p>
        ) : null}
        {!full ? (
          <>
            <p role="status" className="text-lead">
              <StatusText tone="warn">{c.unfinished}</StatusText>
            </p>
            <p>
              <Button variant="quiet" asChild>
                <a href="/staff/mfa">{c.finish}</a>
              </Button>
            </p>
          </>
        ) : denied || !s ? (
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c.notYours}</StatusText>
          </p>
        ) : (
          <>
            <p className="mb-3 text-lead" data-testid="parent-path-state">
              <b className="font-semibold">{c.state}: </b>
              <StatusText tone={s.open ? "ok" : "warn"}>{!s.open ? c.closed : s.method === "digilocker" ? (digiLocker(baseConfig()).configured ? c.openDl : c.openDlOff) : c.openInterim}</StatusText>
            </p>
            <form method="post" action="/staff/setup/parent-path/action" className="grid max-w-xl gap-3.5">
              <Input name="signoff_ref" label={c.signoff} hint={c.signoffHint} defaultValue={s.signoff_ref ?? ""} maxLength={200} autoComplete="off" />
              <Input name="digilocker_ref" label={c.dl} hint={c.dlHint} defaultValue={s.digilocker_ref ?? ""} maxLength={200} autoComplete="off" />
              <div className="flex flex-wrap gap-3">
                <Button variant="primary" type="submit">
                  {c.save}
                </Button>
              </div>
            </form>
            <form method="post" action="/staff/setup/parent-path/action" className="mt-3">
              <Button variant="secondary" type="submit">
                {c.clear}
              </Button>
            </form>
          </>
        )}
      </MarginRow>
    </StaffFrame>
  );
}
