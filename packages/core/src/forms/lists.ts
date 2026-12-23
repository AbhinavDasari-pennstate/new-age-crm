// The fields a college's application form may ask, as the web tier needs them: the key, the type, where it is kept, whether
// the value is encrypted before it is sent (`sealed`) and the options of a choice. The database holds the same list
// (app.form_fields) and refuses anything else; lists.test.ts reads the migration and keeps the two equal.

export type FieldType = "text" | "long_text" | "number" | "percent" | "year" | "date" | "choice" | "yesno" | "state" | "subjects" | "amount" | "phone" | "email" | "apaar";
export type FieldTarget = "applicants" | "applications" | "applicant_sensitive" | "guardians" | "academic_records";

export type FixedField = {
  key: string;
  type: FieldType;
  target: FieldTarget;
  column: string;
  /** The guardian's relation or the academic record's kind. */
  relation: string | null;
  sealed: boolean;
  options: readonly string[] | null;
  mayRequire: boolean;
};

const field = (key: string, type: FieldType, target: FieldTarget, column: string, relation: string | null = null, sealed = false, options: readonly string[] | null = null): FixedField => ({
  key, type, target, column, relation, sealed, options, mayRequire: key !== "apaar_id",
});

export const FIXED_FIELDS: readonly FixedField[] = [
  field("legal_name", "text", "applicants", "legal_name"),
  field("gender", "choice", "applicants", "gender", null, false, ["female", "male", "other", "prefer_not"]),
  field("nationality", "text", "applicants", "nationality"),
  field("domicile_state", "state", "applicants", "domicile_state"),
  field("quota", "choice", "applications", "quota", null, false, ["general", "nri", "foreign", "management"]),
  field("category", "choice", "applicant_sensitive", "category", null, false, ["gen", "ews", "obc_ncl", "sc", "st"]),
  field("category_certificate_no", "text", "applicant_sensitive", "category_certificate_no_enc", null, true),
  field("accessibility_support", "yesno", "applicant_sensitive", "needs_support", null, false, ["yes", "no"]),
  field("pwd_type", "text", "applicant_sensitive", "pwd_type_enc", null, true),
  field("pwd_percentage", "percent", "applicant_sensitive", "pwd_percentage_enc", null, true),
  field("minority_status", "text", "applicant_sensitive", "minority_status"),
  field("religion", "text", "applicant_sensitive", "religion"),
  field("family_income", "amount", "applicant_sensitive", "family_income_enc", null, true),
  field("passport_no", "text", "applicant_sensitive", "passport_no_enc", null, true),
  field("apaar_id", "apaar", "applicant_sensitive", "apaar_id_enc", null, true),
  ...["father", "mother", "guardian"].flatMap((rel) => [
    field(`${rel}_name`, "text", "guardians", "name", rel),
    field(`${rel}_occupation`, "text", "guardians", "occupation", rel),
    field(`${rel}_phone`, "phone", "guardians", "phone_enc", rel, true),
    field(`${rel}_email`, "email", "guardians", "email_enc", rel, true),
    field(`${rel}_income`, "amount", "guardians", "annual_income_enc", rel, true),
  ]),
  ...[["class10", "class_10"], ["class12", "class_12"]].flatMap(([prefix, kind]) => [
    field(`${prefix}_board`, "text", "academic_records", "board", kind),
    field(`${prefix}_school`, "text", "academic_records", "school", kind),
    field(`${prefix}_year`, "year", "academic_records", "exam_year", kind),
    field(`${prefix}_percentage`, "percent", "academic_records", "percentage", kind),
    field(`${prefix}_subjects`, "subjects", "academic_records", "subjects", kind),
  ]),
  field("degree_name", "text", "academic_records", "qualification", "degree"),
  field("degree_university", "text", "academic_records", "board", "degree"),
  field("degree_college", "text", "academic_records", "school", "degree"),
  field("degree_year", "year", "academic_records", "exam_year", "degree"),
  field("degree_percentage", "percent", "academic_records", "percentage", "degree"),
  field("test_name", "text", "academic_records", "test_name", "test"),
  field("test_year", "year", "academic_records", "exam_year", "test"),
  field("test_roll_number", "text", "academic_records", "roll_number_enc", "test", true),
  field("test_score", "number", "academic_records", "test_score", "test"),
];

/** The types a college's own question may have. Its key is `q_` and eight letters or digits. */
export const OWN_TYPES = ["text", "long_text", "number", "date", "choice", "yesno"] as const satisfies readonly FieldType[];
export const OWN_KEY = /^q_[A-Za-z0-9]{8}$/;

export type Words = { en: string; hi: string };
export type FormField = {
  key: string;
  required: boolean;
  label: Words;
  help?: Words;
  show_if?: { field: string; value: string };
  type?: (typeof OWN_TYPES)[number];
  options?: (Words & { value: string })[];
};
export type FormDefinition = { sections: { id: string; title: Words; fields: FormField[] }[] };
