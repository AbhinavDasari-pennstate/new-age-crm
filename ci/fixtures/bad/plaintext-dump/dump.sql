-- A dump of a staging database in which two contact values were stored in the clear. Every value here is invented.
-- phone_masked holds a whole number as text, and phone_enc holds a phone number as plain bytes (the hex of its digits).
COPY app.leads (id, enquiry_ref, phone_bidx, phone_masked, email_bidx, email_masked) FROM stdin;
00000000-0000-4000-8000-000000000001	ENQ-1	bidx1	9810012345	bidx2	s***@e***.test
\.
COPY app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc) FROM stdin;
00000000-0000-4000-8000-000000000001	00000000-0000-4000-8000-0000000000aa	\\x39383130303637383930	\\x00	\N
\.
