import { publishNoticeSql } from "./notices";

// Prints the SQL that publishes the next notice version (both languages) for COLLEGE_NAME. Run by the college's operator
// with the service connection; see the README, "Enquiry and consent". It writes nothing itself.
const college = process.env.COLLEGE_NAME?.trim();
if (!college) {
  console.error("Set COLLEGE_NAME to the college's name as the notice should say it.");
  process.exit(1);
}
process.stdout.write(publishNoticeSql(college));
