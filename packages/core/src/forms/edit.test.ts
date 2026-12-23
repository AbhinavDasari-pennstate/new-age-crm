import { describe, expect, it } from "vitest";
import { applyFormEdit, earlierChoices, optionLines, parseOptionLines, type EditCode, type FieldInput, type FormEdit } from "./edit";
import { OWN_KEY, type FormDefinition, type FormField, type Words } from "./lists";

const w = (en: string, hi = `${en} हि`): Words => ({ en, hi });
const ask = (key: string, extra: Partial<FormField> = {}): FormField => ({ key, required: false, label: w(key), ...extra });
const form = (...sections: [string, ...FormField[]][]): FormDefinition => ({ sections: sections.map(([id, ...fields]) => ({ id, title: w(id), fields })) });
const BASE = form(["a", ask("legal_name"), ask("quota")], ["b", ask("passport_no", { show_if: { field: "quota", value: "nri" } }), ask("gender")]);

// Deterministic ids: each call walks the alphabet on.
const source = () => {
  let n = 0;
  return () => (n++ % 62) / 62;
};
const run = (definition: FormDefinition, edit: FormEdit) => applyFormEdit(definition, edit, source());
const made = (definition: FormDefinition, edit: FormEdit): FormDefinition => {
  const r = run(definition, edit);
  if (!r.ok) throw new Error(r.code);
  return r.definition;
};
const refused = (definition: FormDefinition, edit: FormEdit): EditCode | null => {
  const r = run(definition, edit);
  return r.ok ? null : r.code;
};
const shape = (d: FormDefinition) => d.sections.map((s) => [s.id, ...s.fields.map((f) => f.key)]);
const input = (extra: Partial<FieldInput> = {}): FieldInput => ({ label: w("Hostel"), required: false, ...extra });

describe("sections", () => {
  it("adds one at the end with a new id, and needs a title in both languages", () => {
    const d = made(BASE, { do: "add_section", title: { en: " Marks ", hi: "अंक" } });
    expect(d.sections).toHaveLength(3);
    expect(d.sections[2]).toMatchObject({ title: { en: "Marks", hi: "अंक" }, fields: [] });
    expect(d.sections[2]!.id).toMatch(/^s_[A-Za-z0-9]{8}$/);
    expect(refused(BASE, { do: "add_section", title: w("Marks", " ") })).toBe("missing_title");
    expect(refused(BASE, { do: "add_section", title: w("x".repeat(201)) })).toBe("too_long");
    expect(BASE.sections).toHaveLength(2);
  });
  it("renames, moves and removes one", () => {
    expect(made(BASE, { do: "rename_section", id: "b", title: w("NRI") }).sections[1]!.title.en).toBe("NRI");
    expect(refused(BASE, { do: "rename_section", id: "b", title: w("") })).toBe("missing_title");
    expect(refused(BASE, { do: "rename_section", id: "nope", title: w("NRI") })).toBe("not_found");
    const two = form(["a", ask("legal_name")], ["b", ask("gender")]);
    expect(shape(made(two, { do: "move_section", id: "b", by: -1 }))).toEqual([["b", "gender"], ["a", "legal_name"]]);
    expect(shape(made(two, { do: "move_section", id: "a", by: -1 }))).toEqual(shape(two));
    expect(shape(made(two, { do: "remove_section", id: "a" }))).toEqual([["b", "gender"]]);
    expect(refused(two, { do: "remove_section", id: "nope" })).toBe("not_found");
  });
  it("keeps a section that a later condition reaches into, and keeps it before that condition", () => {
    expect(refused(BASE, { do: "remove_section", id: "a" })).toBe("in_use");
    expect(refused(BASE, { do: "move_section", id: "b", by: -1 })).toBe("in_use");
    expect(refused(BASE, { do: "move_section", id: "a", by: 1 })).toBe("in_use");
    // The section holding the condition may go: nothing points into it.
    expect(shape(made(BASE, { do: "remove_section", id: "b" }))).toEqual([["a", "legal_name", "quota"]]);
  });
  it("holds 20", () => {
    const full = form(...Array.from({ length: 20 }, (_, i): [string] => [`s${i}`]));
    expect(refused(full, { do: "add_section", title: w("One more") })).toBe("too_many_sections");
  });
});

describe("fixed fields", () => {
  it("adds several at once, in the list's order, with the default words in both languages and nothing required", () => {
    const d = made(BASE, { do: "add_fields", section: "b", keys: ["apaar_id", "category"] });
    expect(shape(d)[1]).toEqual(["b", "passport_no", "gender", "category", "apaar_id"]);
    expect(d.sections[1]!.fields[2]).toEqual({ key: "category", required: false, label: { en: "Category", hi: "श्रेणी" } });
    expect(d.sections[1]!.fields[3]!.help?.hi).toMatch(/\p{Script=Devanagari}/u);
  });
  it("refuses none, an unknown one, one already asked and a section that is not there", () => {
    expect(refused(BASE, { do: "add_fields", section: "b", keys: [] })).toBe("no_fields");
    expect(refused(BASE, { do: "add_fields", section: "b", keys: ["aadhaar"] })).toBe("unknown_field");
    expect(refused(BASE, { do: "add_fields", section: "b", keys: ["quota"] })).toBe("duplicate_field");
    expect(refused(BASE, { do: "add_fields", section: "nope", keys: ["category"] })).toBe("not_found");
  });
  it("holds 40 fields a section and 150 a form", () => {
    const own = (from: number, n: number) => Array.from({ length: n }, (_, i) => ask(`q_${String(from + i).padStart(8, "0")}`, { type: "text" }));
    expect(refused(form(["a", ...own(0, 40)]), { do: "add_fields", section: "a", keys: ["category"] })).toBe("too_many_fields");
    const big = form(["a", ...own(0, 40)], ["b", ...own(40, 40)], ["c", ...own(80, 40)], ["d", ...own(120, 30)]);
    expect(refused(big, { do: "add_fields", section: "d", keys: ["category"] })).toBe("form_full");
    expect(refused(big, { do: "add_own", section: "d", field: input({ type: "text" }) })).toBe("form_full");
  });
});

describe("the college's own question", () => {
  it("gets a q_ key and keeps its type, help and condition", () => {
    const d = made(BASE, { do: "add_own", section: "b", field: input({ type: "long_text", required: true, help: w("Say why"), show_if: { field: "quota", value: "nri" } }) });
    const f = d.sections[1]!.fields.at(-1)!;
    expect(f.key).toMatch(OWN_KEY);
    expect(f).toEqual({ key: f.key, required: true, type: "long_text", label: w("Hostel"), help: w("Say why"), show_if: { field: "quota", value: "nri" } });
  });
  it("gives a choice one value per option, taken from its English words", () => {
    const d = made(BASE, { do: "add_own", section: "a", field: input({ type: "choice", options: [w("Shared"), w("Single")] }) });
    expect(d.sections[0]!.fields.at(-1)!.options).toEqual([{ value: "Shared", ...w("Shared") }, { value: "Single", ...w("Single") }]);
  });
  it("is refused without words, a type or options that fit", () => {
    const add = (field: FieldInput) => refused(BASE, { do: "add_own", section: "a", field });
    expect(add(input({ type: "text", label: w("Hostel", "") }))).toBe("missing_label");
    expect(add(input({ type: "text", help: w("", "क्यों") }))).toBe("missing_help");
    expect(add(input({ type: "text", help: w("x".repeat(501)) }))).toBe("too_long");
    expect(add(input())).toBe("bad_type");
    expect(add(input({ type: "choice", options: [] }))).toBe("bad_options");
    expect(add(input({ type: "choice", options: [w("Shared"), w("Shared")] }))).toBe("bad_options");
    expect(add(input({ type: "choice", options: [w("Shared", " ")] }))).toBe("bad_options");
    expect(add(input({ type: "choice", options: Array.from({ length: 31 }, (_, i) => w(`o${i}`)) }))).toBe("too_many_options");
    expect(add(input({ type: "choice", options: [w("x".repeat(201))] }))).toBe("too_long");
  });
  it("has a condition only on an earlier field's own option", () => {
    const add = (show_if: { field: string; value: string }, section = "a") => refused(BASE, { do: "add_own", section, field: input({ type: "text", show_if }) });
    expect(add({ field: "quota", value: "nri" })).toBeNull();
    expect(add({ field: "quota", value: "rich" })).toBe("bad_condition");
    expect(add({ field: "legal_name", value: "nri" })).toBe("bad_condition");
    // gender comes after section a.
    expect(add({ field: "gender", value: "female" })).toBe("bad_condition");
    expect(add({ field: "gender", value: "female" }, "b")).toBeNull();
  });
});

const ROOM = ask("q_room0001", { type: "choice", options: [{ value: "Shared", en: "Shared", hi: "साझा" }, { value: "solo", en: "Single", hi: "एकल" }] });
const HOSTEL = form(["a", ROOM, ask("q_why00001", { type: "text", show_if: { field: "q_room0001", value: "solo" } })]);

describe("changing a field", () => {
  it("keeps the stored value of an option whose English words stay, because drafts hold that value", () => {
    const d = made(HOSTEL, { do: "change_field", key: "q_room0001", field: input({ type: "choice", options: [w("Single", "अकेला"), w("None"), w("Shared")] }) });
    expect(d.sections[0]!.fields[0]!.options).toEqual([{ value: "solo", en: "Single", hi: "अकेला" }, { value: "None", ...w("None") }, { value: "Shared", ...w("Shared") }]);
  });
  it("gives a new option a value of its own when the words were another option's value before", () => {
    const d = made(HOSTEL, { do: "change_field", key: "q_room0001", field: input({ type: "choice", options: [w("Single"), w("solo")] }) });
    expect(d.sections[0]!.fields[0]!.options!.map((o) => o.value)).toEqual(["solo", "solo 2"]);
  });
  it("writes the words, the must-answer and the condition of a fixed field, and drops help and condition left empty", () => {
    const d = made(BASE, { do: "change_field", key: "passport_no", field: { label: w("Passport"), required: true, help: w("", ""), show_if: null } });
    expect(d.sections[1]!.fields[0]).toEqual({ key: "passport_no", required: true, label: w("Passport") });
    // A fixed field's type and options come from the list, whatever is posted.
    const q = made(BASE, { do: "change_field", key: "gender", field: input({ type: "text", options: [w("x")] }) });
    expect(q.sections[1]!.fields[1]).toEqual({ key: "gender", required: false, label: w("Hostel") });
  });
  it("refuses a must-answer APAAR id, a missing key and a condition that looks forward", () => {
    const apaar = form(["a", ask("apaar_id")]);
    expect(refused(apaar, { do: "change_field", key: "apaar_id", field: input({ required: true }) })).toBe("apaar_required");
    expect(refused(BASE, { do: "change_field", key: "nope", field: input() })).toBe("not_found");
    expect(refused(BASE, { do: "change_field", key: "legal_name", field: input({ show_if: { field: "quota", value: "nri" } }) })).toBe("bad_condition");
  });
  it("refuses to take away what a later condition points at", () => {
    expect(refused(HOSTEL, { do: "change_field", key: "q_room0001", field: input({ type: "choice", options: [w("Shared")] }) })).toBe("in_use");
    expect(refused(HOSTEL, { do: "change_field", key: "q_room0001", field: input({ type: "text" }) })).toBe("in_use");
  });
});

describe("moving and removing a field", () => {
  it("moves within its section and removes", () => {
    expect(shape(made(BASE, { do: "move_field", key: "quota", by: -1 }))[0]).toEqual(["a", "quota", "legal_name"]);
    expect(shape(made(BASE, { do: "move_field", key: "legal_name", by: -1 }))).toEqual(shape(BASE));
    expect(shape(made(BASE, { do: "remove_field", key: "legal_name" }))[0]).toEqual(["a", "quota"]);
    expect(refused(BASE, { do: "remove_field", key: "nope" })).toBe("not_found");
    expect(refused(BASE, { do: "move_field", key: "nope", by: 1 })).toBe("not_found");
  });
  it("never leaves a condition pointing at a field that is not earlier", () => {
    const d = form(["a", ask("quota"), ask("passport_no", { show_if: { field: "quota", value: "nri" } })]);
    expect(refused(d, { do: "remove_field", key: "quota" })).toBe("in_use");
    expect(refused(d, { do: "move_field", key: "quota", by: 1 })).toBe("in_use");
    expect(refused(d, { do: "move_field", key: "passport_no", by: -1 })).toBe("in_use");
    expect(shape(made(d, { do: "remove_field", key: "passport_no" }))).toEqual([["a", "quota"]]);
  });
});

describe("the choices a condition may name", () => {
  it("are the options of every earlier choice and yes or no, in order", () => {
    const d = form(["a", ask("quota"), ask("legal_name"), ask("accessibility_support")], ["b", ROOM, ask("q_sport001", { type: "yesno" })], ["c", ask("gender")]);
    expect(earlierChoices(d, { key: "q_sport001" }).map((c) => `${c.field}:${c.value}`)).toEqual([
      "quota:general", "quota:nri", "quota:foreign", "quota:management", "accessibility_support:yes", "accessibility_support:no", "q_room0001:Shared", "q_room0001:solo",
    ]);
    expect(earlierChoices(d, { section: "a" }).map((c) => c.field)).not.toContain("q_room0001");
    expect(earlierChoices(d, { section: "a" }).map((c) => c.field)).toContain("accessibility_support");
    expect(earlierChoices(d, { key: "quota" })).toEqual([]);
    expect(earlierChoices(d, { key: "gender" }).at(-1)).toMatchObject({ field: "q_sport001", value: "no", label: w("q_sport001"), option: { en: "No", hi: "नहीं" } });
  });
});

describe("options as typed, one a line", () => {
  it("reads English | Hindi and writes it back", () => {
    expect(parseOptionLines(" Shared | साझा \r\n\nSingle|एकल")).toEqual([{ en: "Shared", hi: "साझा" }, { en: "Single", hi: "एकल" }]);
    expect(parseOptionLines("Shared")).toBeNull();
    expect(parseOptionLines("Shared | साझा | x")).toBeNull();
    expect(parseOptionLines("")).toEqual([]);
    expect(optionLines([{ en: "Shared", hi: "साझा" }])).toBe("Shared | साझा");
  });
});
