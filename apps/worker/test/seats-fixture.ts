import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { TENANT } from "../../../packages/core/src/rbac/fixture";
import type { Applicant, Setup } from "./payments-fixture";
import { sql } from "./payments-support";

// What the three seat integration tests (R2-M9) add to the payment rows: an admission fee on the intake, cells, offers made and accepted by
// app.offer_seat and app.accept_offer, holds that have run out, and the reads the tests make. All of it is SQL, as the payment rows are.

export const ADMISSION_PAISE = 100_000;

type Intake = Pick<Setup, "programmeId" | "intakeId" | "scheduleId">;

/** sql() with the line ends of any machine made the same (psql on Windows writes two characters). */
const lines = (text: string): string => sql(text).replaceAll("\r\n", "\n");

/** The admission fee of the intake, and one cell for each category given, with that many seats. */
export function seatCells(w: Intake, cells: Record<string, number>): Record<string, string> {
  const ids = Object.fromEntries(Object.keys(cells).map((category) => [category, randomUUID()]));
  sql(`
insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values ('${TENANT.T1}', '${w.scheduleId}', 'admission_fee', ${ADMISSION_PAISE});
${Object.entries(cells).map(([category, n]) => `insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned) values ('${ids[category]}', '${TENANT.T1}', '${w.programmeId}', '${w.intakeId}', '${category}', 'none', 'general', ${n});`).join("\n")}
`);
  return ids;
}

/** Each of them is offered a seat of the cell and accepts it. */
export function offerSeats(people: Applicant[], cellId: string): void {
  const answers = lines(people.map((a) => `select app.accept_offer((app.offer_seat('${a.applicationId}', '${cellId}', now() + interval '1 day') ->> 'offer_id')::uuid);`).join("\n"));
  if (answers !== people.map(() => "accepted").join("\n")) throw new Error(`the offers were not accepted: ${answers}`);
}

const list = (people: Applicant[]): string => people.map((a) => `'${a.applicationId}'`).join(", ");

/** Their holds run out, and the expiry job releases them. */
export function runHoldsOut(people: Applicant[]): void {
  sql(`update app.seat_allocations set held_at = now() - interval '2 hours', expires_at = now() - interval '1 second' where application_id in (${list(people)}) and status = 'held';
select app.expire_holds_impl(200);`);
}

export const setSeats = (cellId: string, n: number): void => void sql(`update app.seat_matrix set sanctioned = ${n} where id = '${cellId}';`);

/** A captured admission payment for each, with no seat decided yet: only a direct row can stand like that. Answers the payment ids in order. */
export function capturedPayments(people: Applicant[]): string[] {
  const ids = people.map(() => randomUUID());
  sql(people.map((a, i) => `insert into app.payments (id, tenant_id, application_id, payer, purpose, amount_paise, status, method, captured_at, razorpay_order_id, razorpay_payment_id, offer_id)
select '${ids[i]}', tenant_id, application_id, 'applicant', 'admission_fee', ${ADMISSION_PAISE}, 'captured', 'upi', now(), 'order_${ids[i]}', 'pay_${ids[i]}', id from app.offers where application_id = '${a.applicationId}';`).join("\n"));
  return ids;
}

/** Their queued refunds are marked paid, so that a later file's refund pass (50 at a time, oldest first) is not filled by them. */
export const settleRefunds = (people: Applicant[]): void =>
  void sql(`update app.refunds set status = 'processed', processed_at = now() where application_id in (${list(people)}) and status = 'queued';`);

/** The seat rows of these people, one "status:reason" for each, sorted. */
export const seatsOf = (people: Applicant[]): string =>
  sql(`select coalesce(string_agg(status || coalesce(':' || released_reason, ''), ',' order by status, released_reason), '') from app.seat_allocations where application_id in (${list(people)});`);

/** The payments of these people by status, and the refunds by reason, status and amount, as "name=count" lines. */
export const moneyOf = (people: Applicant[]): string =>
  lines(`select 'payment ' || status || '=' || count(*) from app.payments where purpose = 'admission_fee' and application_id in (${list(people)}) group by status order by status;
select 'refund ' || reason || ' ' || status || ' ' || amount_paise || '=' || count(distinct payment_id) || '/' || count(*) from app.refunds where application_id in (${list(people)}) group by reason, status, amount_paise order by 1;`);

/** What one free seat and this many people leaves behind: one Allocated row, the rest refunded whole and first in the queue. */
export const raceOutcome = (cellId: string, people: Applicant[]): string =>
  lines(`select 'allocated=' || count(*) filter (where status = 'allocated') || ' taken=' || count(*) filter (where status in ('held', 'allocated')) from app.seat_allocations where seat_matrix_id = '${cellId}';
select 'over=' || count(*) from app.seat_matrix s where s.id = '${cellId}' and app.seats_taken(s.id) > s.sanctioned;
select 'lost=' || count(*) || ' positions=' || coalesce(min(position), 0) || '-' || coalesce(max(position), 0) || ' distinct=' || count(distinct position) from app.waitlist_entries where reason = 'lost_last_seat' and application_id in (${list(people)});`) + `\n${moneyOf(people)}`;

export const oneSeatOf = (n: number): string => `allocated=1 taken=1
over=0
lost=${n - 1} positions=1-${n - 1} distinct=${n - 1}
payment captured=1
payment captured_no_seat=${n - 1}
refund captured_no_seat queued ${ADMISSION_PAISE}=${n - 1}/${n - 1}`;

// ---- many sessions at once -------------------------------------------------------------------------------------------------

/** One psql of its own, not waited for, so that many can run at the same time. Each statement is its own transaction. */
function session(text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["exec", "-i", "supabase_db_newage", "psql", "-U", "postgres", "-d", "postgres", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-f", "-"]);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim()))));
    child.stdin.end(text);
  });
}

/** What the worker does with a payment that met a busy row (55P03): it comes again. Any other error, a deadlock too, stays an error. */
export async function again<T>(run: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await run();
    } catch (err) {
      const e = err as { code?: string; message: string };
      if (tries === 5 || !(e.code === "55P03" || e.message.includes("55P03"))) throw err;
    }
  }
}

/** Runs each statement in a session of its own, all starting at the same moment of the database's clock. Answers their last lines. */
export async function atOnce(statements: string[], inSeconds = 12): Promise<string[]> {
  const at = sql(`select clock_timestamp() + interval '${inSeconds} seconds';`);
  return Promise.all(statements.map((statement) => again(async () => (await session(`select pg_sleep_until('${at}');\n${statement}\n`)).split(/\r?\n/).at(-1)!.trim())));
}

/** In groups of ten: PostgREST serves about that many at a time. */
export async function inTens<A, B>(items: A[], run: (item: A) => Promise<B>): Promise<B[]> {
  const out: B[] = [];
  for (let i = 0; i < items.length; i += 10) out.push(...(await Promise.all(items.slice(i, i + 10).map(run))));
  return out;
}

