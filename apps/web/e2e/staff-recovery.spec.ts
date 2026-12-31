import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, TOTP_CODE } from "./support/env";
import { backendState, expectAccessible, openParentPath, resetBackend, signInAsStaff, turnEighteen, type ParentChild } from "./support/helpers";
import { childDetails, consent, readyParent } from "./support/parent";

test.beforeEach(resetBackend);

const dmy = (iso: string): { day: string; month: string; year: string } => {
  const [year = "", month = "", day = ""] = iso.split("-");
  return { day: String(Number(day)), month: String(Number(month)), year };
};

// Another person on another device, the same screen size as the page that is driving the test.
const otherPerson = async (browser: Browser, like: Page): Promise<Page> => (await browser.newContext({ baseURL: APP, viewport: like.viewportSize() })).newPage();

async function staffAs(browser: Browser, like: Page, account: string): Promise<Page> {
  const page = await otherPerson(browser, like);
  await signInAsStaff(page, account);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  return page;
}

/** A parent adds Maya; the daily job then opens her turning-18 case; she claims the profile with her own contact and asks for a staff check. */
async function studentAsksForStaffCheck(browser: Browser, parentPage: Page): Promise<{ student: Page; child: ParentChild }> {
  await openParentPath();
  await readyParent(parentPage);
  await consent(parentPage);
  await childDetails(parentPage, "Maya");
  await expect(parentPage).toHaveURL(/\/account\?added=/);
  const made = (await backendState()).parent.children[0]!;
  await turnEighteen(made.leadId);
  const child = (await backendState()).parent.children[0]!;

  const student = await otherPerson(browser, parentPage);
  await student.goto("/claim");
  await student.getByLabel("Reference number").fill(child.ref);
  const d = dmy(child.dob);
  await student.getByLabel("Day").fill(d.day);
  await student.getByLabel("Month").fill(d.month);
  await student.getByLabel("Year").fill(d.year);
  await student.getByLabel("Your own mobile number or email address").fill("maya@student.test");
  await expect(student.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await student.getByRole("button", { name: "Send me a code" }).click();
  await expect(student).toHaveURL(/\/claim\/verify/);
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  await student.getByLabel("Code", { exact: true }).fill(code);
  await student.getByRole("button", { name: "Confirm and continue" }).click();
  await expect(student).toHaveURL(/\/claim\/identify/);
  return { student, child };
}

test("turning 18: a code alone moves nothing; a counsellor records, a different team lead approves, and only then does the profile move", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { student, child } = await studentAsksForStaffCheck(browser, page);

  // The parent is told that Maya is 18, and the profile is still the parent's.
  await page.goto("/account");
  await expect(page.getByTestId("turning18")).toContainText("Maya is 18 now");

  // A code on her own contact proved the contact, not a right to the profile: the owner is still the parent.
  let s = await backendState();
  expect(s.parent.children[0]).toMatchObject({ handedTo: null, case: { status: "open", claimant: expect.any(String) } });
  expect(s.parent.children[0]?.ownerId).toBe(child.ownerId);
  await expectAccessible(student);

  // She asks for a counsellor to check her identity; it goes to staff and still moves nothing.
  await student.getByRole("button", { name: "Ask a counsellor instead" }).click();
  await expect(student).toHaveURL(/\/account$/);
  await expect(student.getByTestId("claim-status")).toContainText("A counsellor is checking your identity. When they approve, the profile becomes yours on this page. If the request shows as open again, they could not confirm you: ask the admissions office.");
  await expect(student.getByTestId("claim-status")).not.toContainText("will show the decision");
  s = await backendState();
  expect(s.parent.children[0]).toMatchObject({ handedTo: null, case: { status: "recovery", recorded: null } });
  await expectAccessible(student);
  // The parent's page says the same two things about the same wait.
  await page.goto("/account");
  await expect(page.getByTestId("turning18")).toContainText("Maya asked for help confirming who they are. A counsellor is checking. When they approve, the profile becomes theirs and this page will say so. If the request shows as open again, the counsellor could not confirm them: ask the admissions office.");

  // The counsellor records how and which document, never a number. The form has two lists and one button: no text box.
  const cns = await staffAs(browser, page, "ravi@college.test");
  await expect(cns.getByRole("link", { name: /Identity/ }).first()).toBeVisible();
  await cns.goto("/staff/claims");
  await expect(cns.getByRole("heading", { level: 1, name: "Identity checks" })).toBeVisible();
  const row = cns.getByTestId("identity-check");
  await expect(row).toContainText("Maya Rao");
  await expect(row).toContainText(child.ref);
  await expectAccessible(cns);
  const form = row.locator("form").first();
  await expect(form.locator("select")).toHaveCount(2);
  await expect(form.locator('input:not([type="hidden"]), textarea')).toHaveCount(0);
  await expect(cns.getByRole("button", { name: /Approve/ })).toHaveCount(0);
  await cns.getByLabel("How you checked").selectOption("in_person");
  await cns.getByLabel("Which document").selectOption("aadhaar_card");
  await cns.getByRole("button", { name: /Record that I checked/ }).click();
  await expect(cns.getByText("Recorded. A team lead now needs to approve.")).toBeVisible();
  await expect(cns.getByTestId("recorded")).toContainText("Checked in person. Document: Aadhaar card.");
  await expect(cns.getByText("Waiting for a team lead to approve.")).toBeVisible();
  s = await backendState();
  expect(s.parent.children[0]?.case).toMatchObject({ status: "recovery", recorded: { method: "in_person", documentType: "aadhaar_card" } });
  // What was kept is the method, the document type, who and when: no field exists for a number.
  expect(Object.keys(s.parent.children[0]?.case?.recorded ?? {}).sort()).toEqual(["at", "by", "documentType", "method"]);

  // A counsellor alone cannot finish: a hand-made approve is refused and nothing moves.
  const refused = await cns.request.post("/staff/claims/action", { form: { action: "approve", case_id: child.leadId }, headers: { origin: APP }, maxRedirects: 0 });
  expect(refused.headers().location).toContain("error=denied");
  expect((await backendState()).parent.children[0]).toMatchObject({ handedTo: null, case: { status: "recovery" } });

  // A team lead approves. The profile now belongs to Maya, the parent keeps a name and a reference, the parent is told.
  const tl = await staffAs(browser, page, "tara@college.test");
  await tl.goto("/staff/claims");
  await expect(tl.getByTestId("recorded")).toContainText("Checked in person. Document: Aadhaar card.");
  await expect(tl.getByLabel("How you checked")).toHaveCount(0);
  await expectAccessible(tl);
  await tl.getByRole("button", { name: /^Approve: Maya/ }).click();
  await expect(tl.getByText("Approved. The profile now belongs to the student. The parent's account shows the change.")).toBeVisible();
  s = await backendState();
  expect(s.parent.children[0]).toMatchObject({ handedTo: s.parent.children[0]?.case?.claimant, formerParent: child.ownerId, superseded: true, case: { status: "handed_over" } });
  expect(s.parent.told.map((t) => t.kind)).toEqual(["turning18_notice", "handover_done"]);
  expect(s.parent.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["claim_started", "recovery_requested", "identity_check_recorded", "identity_check_approved"]));

  // The parent's account: a name and a reference only, no longer the child's consents.
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Now deciding for themselves" })).toBeVisible();
  await expect(page.getByText(/^Maya Rao \(ref\. NA-[\w-]+\) took over their own profile on \d{1,2} \w+ \d{4} and now decides for themselves/)).toBeVisible();
  await expect(page.getByText(/You can still pay fees for them\.$/)).toBeVisible();
  await expect(page.getByText(/took over this profile|pay fees for this profile/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Withdraw this consent/ })).toHaveCount(0);
  await expectAccessible(page);

  // Maya's account: her profile, the old consent shown as replaced, and a choice of her own. Nothing is ticked for her.
  await student.goto("/account");
  await expect(student.getByTestId("enquiry-ref")).toHaveText(child.ref);
  await expect(student.getByText(/^Ended on \d{1,2} \w+ \d{4}, when the profile became yours$/)).toBeVisible();
  await expect(student.getByTestId("parent-keeps")).toHaveText("Your parent or guardian can see your name, your reference number, your fees and payments and any offer, and can pay fees for you. They cannot see anything else.");
  // The consent the parent gave still reads in the parent's words.
  await expect(student.getByText("Contact me about my child's enquiry", { exact: true })).toBeVisible();
  const own = student.getByRole("checkbox", { name: /Contact me about my enquiry/ });
  await expect(own).not.toBeChecked();
  await expectAccessible(student);
  await own.check();
  await student.getByRole("button", { name: "Save my choices" }).click();
  await expect(student.getByText("Saved. Thank you.")).toBeVisible();
  // The consent Maya gave herself reads in the words she saw, not the parent's.
  await expect(student.getByText("Contact me about my child's enquiry", { exact: true })).toHaveCount(0);
  await expect(student.getByText("Contact me about my enquiry", { exact: true }).first()).toBeVisible();
  s = await backendState();
  expect(s.consents.filter((c) => c.leadId === child.leadId).map((c) => `${c.kind}:${c.channel}`)).toEqual(["given:parent_path", "given:portal"]);
});

test("a person cannot approve the check they recorded, and a rejection sends the claim back", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { student, child } = await studentAsksForStaffCheck(browser, page);
  await student.getByRole("button", { name: "Ask a counsellor instead" }).click();
  await expect(student).toHaveURL(/\/account$/);
  const tl = await staffAs(browser, page, "tara@college.test");
  await tl.goto("/staff/claims");
  await tl.getByLabel("How you checked").selectOption("video_call");
  await tl.getByLabel("Which document").selectOption("passport");
  await tl.getByRole("button", { name: /Record that I checked/ }).click();
  await expect(tl.getByText("Recorded.")).toBeVisible();
  // Recorded by this team lead: no approve button for them, and a hand-made one is refused.
  await expect(tl.getByRole("button", { name: /Approve/ })).toHaveCount(0);
  const same = await tl.request.post("/staff/claims/action", { form: { action: "approve", case_id: child.leadId }, headers: { origin: APP }, maxRedirects: 0 });
  expect(same.headers().location).toContain("error=same_person");
  expect((await backendState()).parent.children[0]).toMatchObject({ handedTo: null, case: { status: "recovery" } });

  // A team lead can send it back: the claim returns to open, nothing moved, and the student can start again.
  const rejected = await tl.request.post("/staff/claims/action", { form: { action: "reject", case_id: child.leadId }, headers: { origin: APP }, maxRedirects: 0 });
  expect(rejected.headers().location).toContain("done=rejected");
  expect((await backendState()).parent.children[0]).toMatchObject({ handedTo: null, case: { status: "open", claimant: expect.any(String), recorded: null } });
  await student.goto("/account");
  await expect(student.getByTestId("claim-status")).toContainText("Your request is open. Choose how to confirm who you are. You have until");
  await expect(student.getByTestId("claim-status")).not.toContainText("DigiLocker");
  await expect(student.getByTestId("claim-status")).not.toContainText("A counsellor is checking");
});

test("an administrator has no identity checks page, and a student with the wrong date of birth is told nothing about whose profile it is", async ({ page, browser }) => {
  await openParentPath();
  await readyParent(page);
  await consent(page);
  await childDetails(page, "Maya");
  const made = (await backendState()).parent.children[0]!;
  await turnEighteen(made.leadId);
  const child = (await backendState()).parent.children[0]!;

  const student = await otherPerson(browser, page);
  await student.goto("/claim");
  await expectAccessible(student);
  await student.getByLabel("Reference number").fill(child.ref);
  await student.getByLabel("Day").fill("1");
  await student.getByLabel("Month").fill("1");
  await student.getByLabel("Year").fill(String(new Date().getFullYear() - 20));
  await student.getByLabel("Your own mobile number or email address").fill("someone@student.test");
  await expect(student.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await student.getByRole("button", { name: "Send me a code" }).click();
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  await student.getByLabel("Code", { exact: true }).fill(code);
  await student.getByRole("button", { name: "Confirm and continue" }).click();
  // The same sentence as for an unknown reference, and no profile moved or claimed.
  await expect(student).toHaveURL(/\/claim\?/);
  await expect(student.getByText("We could not match those details")).toBeVisible();
  expect(await student.content()).not.toContain("Maya");
  expect((await backendState()).parent.children[0]).toMatchObject({ handedTo: null, case: { claimant: null } });

  const adm = await staffAs(browser, page, "admin@college.test");
  await adm.goto("/staff/claims");
  await expect(adm.getByText("Your roles do not include this page.")).toBeVisible();
  await expect(adm.getByRole("button", { name: /Approve|Record/ })).toHaveCount(0);
});
