import { allFields, earlierChoices, FIELD_GROUPS, FIELD_WORDS, fieldType, LIMITS, optionLines, OWN_TYPES, type Choice, type FormDefinition, type FormField, type Words } from "@newage/core/forms";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "../../../../../components/ui/button";
import { Input } from "../../../../../components/ui/input";
import { MarginHeading, MarginRow, PageHeader } from "../../../../../components/ui/margin";
import { StatusText } from "../../../../../components/ui/status-text";
import { baseConfig } from "../../../../../lib/config";
import { conditionWords, fieldLine, FORM_COOKIE, formStatus, type ApplicationForm, type Typed } from "../../../../../lib/forms-builder";
import { errorText, ftext, typeName, type FormsKey } from "../../../../../lib/forms-copy";
import type { Lang } from "../../../../../lib/messages";
import { SelectField } from "../../../../../lib/select-field";
import { api, nowSeconds, requireStaff } from "../../../../../lib/session-server";
import { openValue } from "../../../../../lib/signed";
import { StaffFrame, staffLang } from "../../../../../lib/staff-frame";
import { TextareaField } from "../../../../../lib/textarea-field";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = "/staff/setup/forms/action";
const link = "inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4";

type Search = Promise<{ edit?: string; done?: string; error?: string }>;
type Section = FormDefinition["sections"][number];
/** The box a refusal is about: the input that gets the message, or "box" for the top of the open box. */
type Wrong = { at: string; text: string } | null;

/** Which input of the open box a refusal is about. */
function wrongAt(code: string, typed: Record<string, string>, editing: string): string {
  const blank = (name: string) => !(typed[name] ?? "").trim();
  const title = editing === "new" || editing.startsWith("section-");
  if (code === "missing_title") return blank("title_en") ? "title_en" : "title_hi";
  if (code === "missing_label") return blank("label_en") ? "label_en" : "label_hi";
  if (code === "missing_help") return blank("help_en") ? "help_en" : "help_hi";
  if (code === "too_long" || code === "asks_aadhaar") return title ? "title_en" : "label_en";
  if (code === "use_own_field") return "label_en";
  if (code === "bad_options" || code === "too_many_options") return "options";
  if (code === "bad_condition") return "show_if";
  return code === "bad_type" ? "type" : "box";
}

export default async function ApplicationFormBuilder({ params, searchParams }: { params: Promise<{ programmeId: string }>; searchParams: Search }) {
  const { programmeId } = await params;
  if (!UUID.test(programmeId)) notFound();
  const q = await searchParams;
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = (k: FormsKey) => ftext(lang, k);
  const who = await api<{ roles?: string[] }>(session, "whoami");
  const roles = who.roles ?? [];
  const form = await api<ApplicationForm>(session, "get_application_form", { p_programme_id: programmeId });
  if (form.code === "not_found") notFound();
  const programme = (await api<{ id: string; name: string; name_hi: string | null }[]>(session, "list_programmes")).find((p) => p.id === programmeId);
  if (!programme) notFound();
  const name = (lang === "hi" ? programme.name_hi : null) ?? programme.name;

  const frame = (sub: string, children: ReactNode) => (
    <StaffFrame session={session} roles={roles} current="/staff/setup/forms" title={name}>
      <PageHeader title={name} sub={sub} hideTitleOnPhone />
      <MarginRow>
        <a href="/staff/setup/forms" className={link}>{t("allForms")}</a>
      </MarginRow>
      {children}
    </StaffFrame>
  );

  if (!form.granted) {
    const unfinished = form.code === "mfa_required";
    return frame(
      t("formTitle"),
      <MarginRow columnClassName="pt-1">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{t(unfinished ? "unfinished" : "notYours")}</StatusText>
        </p>
        {unfinished ? <a href="/staff/mfa" className={link}>{t("mfaLink")}</a> : null}
      </MarginRow>,
    );
  }

  const definition = form.definition;
  const editing = q.edit ?? "";
  const open = [
    "new",
    ...definition.sections.flatMap((s) => [`section-${s.id}`, `remove-${s.id}`, `add-${s.id}`, `own-${s.id}`]),
    ...allFields(definition).map((f) => `field-${f.key}`),
  ].includes(editing);
  const cookie = q.error ? openValue<Typed>((await cookies()).get(FORM_COOKIE)?.value, baseConfig().sessionSecret, "form", nowSeconds()) : null;
  const typed = cookie && cookie.programme === programmeId && cookie.edit === editing ? cookie : null;
  const wrong: Wrong = q.error && open ? { at: wrongAt(q.error, typed?.values ?? {}, editing), text: errorText(q.error, lang) } : null;
  const top = wrong ? t("notSaved") : q.error ? errorText(q.error, lang) : null;
  const done = q.done === "saved" ? t("done_saved") : q.done === "published" ? t("done_published") : null;

  const val = (k: string, fallback: string): string => typed?.values[k] ?? fallback;
  const err = (at: string): string | undefined => (wrong?.at === at ? wrong.text : undefined);
  const href = (edit: string) => `/staff/setup/forms/${programmeId}?edit=${edit}#edit`;
  const hidden = (more: Record<string, string> = {}) =>
    Object.entries({ programme: programmeId, revision: String(form.revision), ...more }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  const cancel = (
    <Button variant="quiet" asChild>
      <a href={`/staff/setup/forms/${programmeId}`}>{t("cancel")}</a>
    </Button>
  );
  const check = (checked: boolean, fieldName: string, value: string, text: string, key?: string) => (
    <label key={key} className="flex min-h-11 items-center gap-3 text-lead">
      <input type="checkbox" name={fieldName} value={value} defaultChecked={checked} className="size-6 flex-none accent-[var(--na-pri)]" />
      {text}
    </label>
  );

  // One open box: a plain form, with any message that belongs to the whole box above its first field.
  const box = (intent: string, more: Record<string, string>, heading: string, body: ReactNode, submit: FormsKey | null, level: "h2" | "h3" = "h3") => {
    const H = level;
    return (
      <form id="edit" method="post" action={ACTION} className="grid gap-3.5 py-3 lg:max-w-xl">
        {hidden({ intent, ...more })}
        <H className="font-serif text-name font-semibold text-pri">{heading}</H>
        {err("box") ? <p className="text-small font-semibold text-hot">{err("box")}</p> : null}
        {body}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {submit ? (
            <Button variant="primary" type="submit">
              {t(submit)}
            </Button>
          ) : null}
          {cancel}
        </div>
      </form>
    );
  };

  const titleBoxes = (s: Section | null) => (
    <>
      <Input name="title_en" label={t("titleEn")} defaultValue={val("title_en", s?.title.en ?? "")} error={err("title_en")} maxLength={LIMITS.label} required lang="en" />
      <Input name="title_hi" label={t("titleHi")} defaultValue={val("title_hi", s?.title.hi ?? "")} error={err("title_hi")} maxLength={LIMITS.label} required lang="hi" />
    </>
  );

  // The boxes of one question: `f` is the field being changed, or null for a new question of the college's own.
  const fieldBoxes = (f: FormField | null, choices: Choice[]) => {
    const own = !f || f.key.startsWith("q_");
    // The database keeps no record of which questions a published version had, so after the first publish every type stays.
    const locked = Boolean(f && own && form.published_version !== null);
    const type = val("type", f ? fieldType(f) : "");
    return (
      <>
        <Input name="label_en" label={t("labelEn")} defaultValue={val("label_en", f?.label.en ?? "")} error={err("label_en")} maxLength={LIMITS.label} required lang="en" />
        <Input name="label_hi" label={t("labelHi")} defaultValue={val("label_hi", f?.label.hi ?? "")} error={err("label_hi")} maxLength={LIMITS.label} required lang="hi" />
        {own && !locked ? (
          <SelectField name="type" label={t("type")} defaultValue={type} error={err("type")} required>
            {f ? null : <option value="">{t("typeChoose")}</option>}
            {OWN_TYPES.map((o) => (
              <option key={o} value={o}>
                {typeName(lang, o)}
              </option>
            ))}
          </SelectField>
        ) : null}
        {f && locked ? (
          <>
            <input type="hidden" name="type" value={fieldType(f)} />
            <p className="text-body text-mut">{t("typeFixed").replace("{type}", typeName(lang, fieldType(f)))}</p>
          </>
        ) : null}
        {own && (!locked || type === "choice") ? (
          <TextareaField name="options" label={t("options")} hint={t("optionsHint")} error={err("options")} defaultValue={val("options", optionLines(f?.options ?? []))} />
        ) : null}
        <TextareaField name="help_en" label={t("helpEn")} hint={t("helpHint")} error={err("help_en")} defaultValue={val("help_en", f?.help?.en ?? "")} maxLength={LIMITS.help} lang="en" />
        <TextareaField name="help_hi" label={t("helpHi")} error={err("help_hi")} defaultValue={val("help_hi", f?.help?.hi ?? "")} maxLength={LIMITS.help} lang="hi" />
        {f?.key === "apaar_id" ? <p className="text-body text-mut">{t("apaarNote")}</p> : check(typed ? typed.values.required === "1" : (f?.required ?? false), "required", "1", t("required"))}
        <SelectField name="show_if" label={t("showIf")} error={err("show_if")} defaultValue={val("show_if", f?.show_if ? `${f.show_if.field}:${f.show_if.value}` : "")}>
          <option value="">{t("always")}</option>
          {choices.map((c) => (
            <option key={`${c.field}:${c.value}`} value={`${c.field}:${c.value}`}>
              {conditionWords(lang, "when", c.label, c.option)}
            </option>
          ))}
        </SelectField>
      </>
    );
  };

  const readyBox = (s: Section) => {
    const asked = new Set(allFields(definition).map((f) => f.key));
    const groups = FIELD_GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => !asked.has(k)) })).filter((g) => g.keys.length > 0);
    return box(
      "add_fields",
      { section: s.id },
      t("addFields"),
      groups.length === 0 ? (
        <p className="text-lead text-mut">{t("allAdded")}</p>
      ) : (
        groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-1 text-lead font-semibold">{g.title[lang]}</legend>
            <div className="grid sm:grid-cols-2 sm:gap-x-4">{g.keys.map((k) => check(typed?.picked.includes(k) ?? false, "field", k, FIELD_WORDS[k]!.label[lang], k))}</div>
          </fieldset>
        ))
      ),
      groups.length === 0 ? null : "add",
    );
  };

  // The buttons of a section or a question: a link opens a box, the rest post as they are.
  const actions = (more: Record<string, string>, about: string, opens: { edit: string; text: FormsKey }, moves: { intent: string; text: FormsKey; shown: boolean }[], asks?: { edit: string; text: FormsKey }) => (
    <form method="post" action={ACTION} className="flex flex-wrap gap-x-4">
      {hidden(more)}
      <Button variant="quiet" asChild>
        <a href={href(opens.edit)} aria-label={`${t(opens.text)}: ${about}`}>
          {t(opens.text)}
        </a>
      </Button>
      {moves.filter((m) => m.shown).map((m) => (
        <Button key={m.intent} variant="quiet" type="submit" name="intent" value={m.intent} aria-label={`${t(m.text)}: ${about}`}>
          {t(m.text)}
        </Button>
      ))}
      {asks ? (
        <Button variant="quiet" asChild>
          <a href={href(asks.edit)} aria-label={`${t(asks.text)}: ${about}`}>
            {t(asks.text)}
          </a>
        </Button>
      ) : null}
    </form>
  );

  // Both languages, the reader's own first.
  const other: Lang = lang === "hi" ? "en" : "hi";
  const both = (w: Words, strong: string) => (
    <>
      <p className={`${strong} break-words`} lang={lang}>{w[lang]}</p>
      <p className="text-small break-words" lang={other}>{w[other]}</p>
    </>
  );

  return frame(
    `${t("formTitle")}${lang === "hi" ? "।" : "."} ${formStatus(lang, form.source === "draft", form.published_version && form.published_at ? { version: form.published_version, at: form.published_at } : null)}`,
    <>
      {top || done ? (
        <MarginRow columnClassName="pt-1">
          <p role="status" className="text-lead">
            <StatusText tone={top ? "hot" : "ok"}>{top ?? done}</StatusText>
          </p>
        </MarginRow>
      ) : null}
      {form.source === "draft" && definition.sections.length > 0 ? (
        <MarginRow columnClassName="py-2">
          <form method="post" action={ACTION} className="grid justify-items-start gap-2">
            {hidden()}
            <Button variant="primary" type="submit" name="intent" value="publish">
              {t("publish")}
            </Button>
            <p className="max-w-prose text-small text-mut">{t("publishNote")}</p>
          </form>
        </MarginRow>
      ) : null}
      {definition.sections.length === 0 ? (
        <MarginRow columnClassName="py-2">
          <p className="max-w-prose text-lead text-mut">{t("noSections")}</p>
        </MarginRow>
      ) : null}

      {definition.sections.map((s, i) => (
        <section key={s.id} id={`s-${s.id}`} aria-label={s.title[lang]}>
          <MarginHeading>
            <span lang={lang} className="break-words">{s.title[lang]}</span>
          </MarginHeading>
          <MarginRow columnClassName="pb-1">
            <p className="text-small break-words text-mut" lang={other}>{s.title[other]}</p>
            {editing === `section-${s.id}`
              ? box("rename_section", { section: s.id }, t("renameSection"), titleBoxes(s), "save")
              : editing === `remove-${s.id}`
              ? box("section_remove", { section: s.id }, t("removeSection"), <p className="text-body">{t("removeSectionNote")}</p>, "remove")
              : actions({ section: s.id }, s.title[lang], { edit: `section-${s.id}`, text: "rename" }, [
                  { intent: "section_up", text: "up", shown: i > 0 },
                  { intent: "section_down", text: "down", shown: i < definition.sections.length - 1 },
                  // A section with questions asks first: one tap would take them all.
                  { intent: "section_remove", text: "remove", shown: s.fields.length === 0 },
                ], s.fields.length > 0 ? { edit: `remove-${s.id}`, text: "remove" } : undefined)}
          </MarginRow>
          {s.fields.length === 0 ? (
            <MarginRow columnClassName="border-t border-rule py-2">
              <p className="text-lead text-mut">{t("noFields")}</p>
            </MarginRow>
          ) : (
            <ul>
              {s.fields.map((f, at) => (
                <li key={f.key} id={`f-${f.key}`}>
                  <MarginRow columnClassName="border-t border-rule py-2">
                    {both(f.label, "text-lead font-semibold")}
                    <p className="text-small break-words text-mut">{fieldLine(lang, f, definition)}</p>
                    {editing === `field-${f.key}`
                      ? box("change_field", { key: f.key }, t("editField"), fieldBoxes(f, earlierChoices(definition, { key: f.key })), "save")
                      : actions({ key: f.key }, f.label[lang], { edit: `field-${f.key}`, text: "edit" }, [
                          { intent: "field_up", text: "up", shown: at > 0 },
                          { intent: "field_down", text: "down", shown: at < s.fields.length - 1 },
                          { intent: "field_remove", text: "remove", shown: true },
                        ])}
                  </MarginRow>
                </li>
              ))}
            </ul>
          )}
          <MarginRow columnClassName="border-t border-rule py-2">
            {editing === `add-${s.id}` ? readyBox(s) : null}
            {editing === `own-${s.id}` ? box("add_own", { section: s.id }, t("addOwn"), fieldBoxes(null, earlierChoices(definition, { section: s.id })), "add") : null}
            {editing === `add-${s.id}` || editing === `own-${s.id}` ? null : (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" wrap asChild>
                  <a href={href(`add-${s.id}`)} aria-label={`${t("addFields")}: ${s.title[lang]}`}>
                    {t("addFields")}
                  </a>
                </Button>
                <Button variant="secondary" wrap asChild>
                  <a href={href(`own-${s.id}`)} aria-label={`${t("addOwn")}: ${s.title[lang]}`}>
                    {t("addOwn")}
                  </a>
                </Button>
              </div>
            )}
          </MarginRow>
        </section>
      ))}

      <MarginRow columnClassName="border-t border-line py-3">
        {editing === "new" ? (
          box("add_section", {}, t("addSection"), titleBoxes(null), "add", "h2")
        ) : (
          <Button variant="secondary" wrap asChild>
            <a href={href("new")}>{t("addSection")}</a>
          </Button>
        )}
      </MarginRow>
    </>,
  );
}
