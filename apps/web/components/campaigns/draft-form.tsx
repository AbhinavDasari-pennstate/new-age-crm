import { SelectField } from "../../lib/select-field";
import type { CampaignFormValues } from "../../lib/campaign-form";
import { ACTION } from "../../lib/campaigns";
import { campaignError, cmfill, cmtext } from "../../lib/campaigns-copy";
import { text } from "../../lib/leads-copy";
import type { SavedView } from "../../lib/leads-api";
import type { Lang } from "../../lib/messages";
import type { Template } from "../../lib/messaging-api";
import { CHANNEL_KEY } from "../../lib/templates";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

const VIEW_CODES = ["view_gone"];
const TEXT_CODES = ["template_unavailable", "template_unregistered", "not_marketing", "has_blanks"];

/** The texts a campaign can carry: marketing, on, approved, with no blank to fill in. */
export const usableTexts = (all: Template[]): Template[] => all.filter((t) => t.active && t.registered && t.category === "marketing" && t.variable_count === 0);

// The form of a draft, new or being changed. With keepView set the campaign already holds a copy of a view, which is a choice of its
// own: the saved view it came from may have been changed or deleted since.
export function CampaignDraftForm({ lang, views, texts, values, error, hidden, keepView }: {
  lang: Lang;
  views: SavedView[];
  texts: Template[];
  values: Pick<CampaignFormValues, "name" | "view_id" | "template_id">;
  /** The refusal of the last save, if this form made it. */
  error?: string;
  /** The campaign being changed and the time it was read at. */
  hidden?: { id: string; seen: string };
  keepView?: string;
}) {
  const t = (k: Parameters<typeof cmtext>[1]) => cmtext(lang, k);
  const said = (codes: string[]) => (error && codes.includes(error) ? (campaignError(error, lang) ?? undefined) : undefined);
  return (
    <form method="post" action={ACTION} className="grid max-w-2xl gap-4">
      <input type="hidden" name="intent" value="save" />
      {hidden ? (
        <>
          <input type="hidden" name="id" value={hidden.id} />
          <input type="hidden" name="seen" value={hidden.seen} />
        </>
      ) : null}
      <Input label={t("name")} name="name" defaultValue={values.name} required maxLength={80} autoComplete="off" error={said(["bad_name"])} />
      <SelectField label={t("view")} name="view_id" defaultValue={values.view_id} required={!keepView} error={said(VIEW_CODES)}>
        <option value="">{keepView ? cmfill(t("keepView"), { view: keepView }) : t("chooseView")}</option>
        {views.map((v) => (
          <option key={v.id} value={v.id}>{v.team_id ? cmfill(t("viewTeam"), { view: v.name }) : v.name}</option>
        ))}
      </SelectField>
      <SelectField label={t("message")} name="template_id" defaultValue={values.template_id} required error={said(TEXT_CODES)}>
        <option value="">{t("chooseMessage")}</option>
        {texts.map((x) => (
          <option key={x.id} value={x.id}>{`${x.name}, ${text(lang, CHANNEL_KEY[x.channel])}, ${t(x.language === "hi" ? "hindi" : "english")}`}</option>
        ))}
      </SelectField>
      <div>
        <Button type="submit" variant={hidden ? "secondary" : "primary"}>{t(hidden ? "saveChanges" : "saveDraft")}</Button>
      </div>
    </form>
  );
}
