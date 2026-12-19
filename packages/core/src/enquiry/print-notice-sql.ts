import { publishNoticeSql } from "./notices";

// Prints the SQL that publishes the next notice version (both languages) for COLLEGE_NAME, and COLLEGE_NAME_HI for the Hindi
// one (the English name when it is not set). Run by the college's operator with the service connection; see the README,
// "Enquiry and consent". It writes nothing itself.
const en = process.env.COLLEGE_NAME?.trim();
if (!en) {
  console.error("Set COLLEGE_NAME to the college's name as the notice should say it.");
  process.exit(1);
}
process.stdout.write(publishNoticeSql({ en, hi: process.env.COLLEGE_NAME_HI?.trim() || en }));
