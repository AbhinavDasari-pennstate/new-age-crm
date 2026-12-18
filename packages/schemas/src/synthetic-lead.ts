import { z } from "zod";

// Reserved test phone range, a project convention (India has no official
// fictional range): the national number is "0000" then six digits. Indian
// mobile numbers start with 6 to 9, so a number starting 0000 can never be
// allocated and no real person can receive a message sent to one.
// Phones are kept in national form on purpose: with the +91 prefix the digits
// form a 12-digit run, which an Aadhaar detector would flag.
export const reservedTestPhone = z.string().regex(/^0000\d{6}$/);

export const syntheticLeadSchema = z.object({
  id: z.string().regex(/^lead-\d{1,6}$/),
  fullName: z.string().min(1),
  phone: reservedTestPhone,
  email: z.email(),
});

export type SyntheticLead = z.infer<typeof syntheticLeadSchema>;
