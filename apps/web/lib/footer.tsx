import { MarginRow } from "../components/ui/margin";
import { dpoContact } from "./config";
import { withQuery } from "./http";
import type { Lang } from "./messages";
import { ptext } from "./privacy-copy";

const link = (lang: Lang, path: string): string => withQuery(path, { lang });

const FOOT: Record<Lang, { dpo: string; dpoOf: (name: string) => string; privacy: string; accessibility: string; none: string }> = {
  en: { dpo: "Data Protection Officer", dpoOf: (n) => `${n}, Data Protection Officer`, privacy: "Privacy notice", accessibility: "Accessibility statement", none: "The college has not yet published the name of its Data Protection Officer." },
  hi: { dpo: "डेटा संरक्षण अधिकारी", dpoOf: (n) => `${n}, डेटा संरक्षण अधिकारी`, privacy: "गोपनीयता सूचना", accessibility: "सुगम्यता वक्तव्य", none: "कॉलेज ने अभी अपने डेटा संरक्षण अधिकारी का नाम प्रकाशित नहीं किया है।" },
};

// The Data Protection Officer's details and the two statements, at the foot of every page a person can reach, public or signed in: the privacy notice promises it (roadmap R1-M6).
export function PublicFooter({ lang }: { lang: Lang }) {
  const t = FOOT[lang];
  const dpo = dpoContact();
  return (
    <div className="mt-6">
      <MarginRow margin={<b className="block pt-[9px] font-semibold text-mar-ink">{ptext(lang, "dpoShort")}</b>} columnClassName="border-t border-line pt-3">
        {dpo ? (
          <p className="text-body" data-testid="dpo-contact">
            <b className="font-semibold">{t.dpoOf(dpo.name)}</b>
            {dpo.email ? (
              <>
                <br />
                <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={`mailto:${dpo.email}`}>
                  {dpo.email}
                </a>
              </>
            ) : null}
            {dpo.phone ? (
              <>
                <br />
                <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={`tel:${dpo.phone.replace(/[^\d+]/g, "")}`}>
                  {dpo.phone}
                </a>
              </>
            ) : null}
          </p>
        ) : (
          <p className="text-body text-mut">{t.none}</p>
        )}
        <p className="mt-1 flex flex-wrap gap-x-4">
          <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={link(lang, "/privacy")}>
            {t.privacy}
          </a>
          <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={link(lang, "/accessibility")}>
            {t.accessibility}
          </a>
        </p>
      </MarginRow>
    </div>
  );
}
