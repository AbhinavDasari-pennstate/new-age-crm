import { redirect } from "next/navigation";
import { ApplicationNotice } from "../../../components/apply/notice";
import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { at, wholeError } from "../../../lib/apply-copy";
import { accountHref, applicant, applicationNotice, ApplyFrame, NothingFound, readMine, readOptions, UUID } from "../../../lib/apply-page";
import { admissionsContact } from "../../../lib/config";
import { parseMyProfiles } from "../../../lib/my-profiles";
import { AdmissionsLinks, H1, Say } from "../../../lib/page-bits";
import { SelectField } from "../../../lib/select-field";
import { api } from "../../../lib/session-server";

export const dynamic = "force-dynamic";

// Start an application, or change the programme choices of a draft (`app`).
type Search = Promise<{ lead?: string; app?: string; error?: string; lang?: string }>;

export default async function Apply({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const { session, lang } = await applicant(q.lang);
  const lead = q.lead ?? "";
  if (!UUID.test(lead)) return <NothingFound lang={lang} />;
  const options = await readOptions(session, lead);
  if (!options.granted) return <NothingFound lang={lang} />;
  const draft = q.app ? (await readMine(session)).find((a) => a.id === q.app && a.lead_id === lead) : undefined;
  if (q.app && !draft) return <NothingFound lang={lang} />;
  if (draft && draft.status !== "draft") redirect(`/account/application/${draft.id}`);

  const me = parseMyProfiles(await api(session, "my_profiles"));
  const parent = me?.kind === "parent";
  const child = parent ? me.profiles.find((p) => p.leadId === lead) : undefined;
  const open = options.intakes.length > 0 && options.programmes.length > 0;
  const notice = !draft && !options.consent && open ? await applicationNotice(lang, parent) : null;
  const unavailable = !draft && !options.consent && open && !notice;
  const error = wholeError(lang, q.error);
  const chosen = draft?.programmes.map((p) => p.id) ?? [];
  const heading = draft ? at(lang, "choicesTitle") : child ? at(lang, "applyFor", { name: child.firstName }) : at(lang, "applyTitle");

  return (
    <ApplyFrame lang={lang} path="/account/apply" query={{ lead, app: draft?.id }}>
      <MarginRow>
        <H1>{notice ? notice.title : heading}</H1>
        {error ? (
          <Say tone="hot" alert>
            {error}
          </Say>
        ) : null}
        {!open || unavailable ? (
          <>
            <p className="my-2 text-lead">{at(lang, unavailable ? "unavailable" : "notOpen")}</p>
            <AdmissionsLinks contact={admissionsContact()} />
            <a className="inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4" href={accountHref(lang)}>
              {at(lang, "account")}
            </a>
          </>
        ) : (
          <form method="post" action="/api/v1/application/start" className="mt-3">
            <input type="hidden" name="lang" value={lang} />
            <input type="hidden" name="lead" value={lead} />
            {draft ? <input type="hidden" name="app" value={draft.id} /> : null}
            {notice ? <ApplicationNotice lang={lang} notice={notice} /> : null}
            {draft ? null : options.intakes.length > 1 ? (
              <SelectField className="mb-4" name="intake" label={at(lang, "intake")} defaultValue={options.intakes[0]!.id}>
                {options.intakes.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.academic_year}
                  </option>
                ))}
              </SelectField>
            ) : (
              <input type="hidden" name="intake" value={options.intakes[0]!.id} />
            )}
            {(["first", "second", "third"] as const).map((label, i) => (
              <SelectField key={label} className="mb-4" name={`p${i + 1}`} label={at(lang, label)} required={i === 0} defaultValue={chosen[i] ?? ""}>
                <option value="">{at(lang, "choose")}</option>
                {options.programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name[lang]}
                  </option>
                ))}
              </SelectField>
            ))}
            <Button variant="primary" wide type="submit">
              {at(lang, draft ? "saveChoices" : "startButton")}
            </Button>
          </form>
        )}
      </MarginRow>
    </ApplyFrame>
  );
}
