import { dpoContact } from "../../lib/config";
import type { Lang } from "../../lib/messages";
import { ptext } from "../../lib/privacy-copy";
import { MarginHeading, MarginRow } from "../ui/margin";

// The Data Protection Officer's contact, which every privacy screen and every reply carries. It reads the college's settings; there is
// no stand-in, and a server with none set (the enquiry refuses to run there) shows nothing rather than a made-up person.
export function DpoContact({ lang, board }: { lang: Lang; board?: boolean }) {
  const d = dpoContact();
  if (!d) return null;
  return (
    <>
      <MarginHeading>{ptext(lang, "myDpo")}</MarginHeading>
      <MarginRow columnClassName="pb-2" margin={<span className="block pt-1 font-semibold text-mar-ink">DPO</span>}>
        <p className="text-lead" data-testid="dpo-contact">
          <b className="font-semibold">{d.name}</b>
          {d.email ? (
            <>
              <br />
              <a className="inline-flex min-h-11 items-center text-pri underline underline-offset-4" href={`mailto:${d.email}`}>{d.email}</a>
            </>
          ) : null}
          {d.phone ? (
            <>
              <br />
              <a className="inline-flex min-h-11 items-center text-pri underline underline-offset-4" href={`tel:${d.phone.replace(/[^+\d]/g, "")}`}>{d.phone}</a>
            </>
          ) : null}
        </p>
        <p className="text-body text-mut">{ptext(lang, "myDpoLede")}</p>
        {board ? <p className="mt-1 text-body text-mut">{ptext(lang, "myBoard")}</p> : null}
      </MarginRow>
    </>
  );
}
