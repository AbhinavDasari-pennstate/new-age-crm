import type { ApplyResult } from "@newage/core/payments";
import { afterAll, describe, expect, it } from "vitest";
import type { Applicant } from "./payments-fixture";
import { paymentsWorld, sql, type World } from "./payments-support";
import { rpc, serviceKey } from "./privacy-support";
import { again, atOnce, capturedPayments, inTens, offerSeats, oneSeatOf, raceOutcome, runHoldsOut, seatCells, seatsOf, setSeats, settleRefunds, moneyOf } from "./seats-fixture";

// R2-M9: payments racing for seats, with real parallel calls: fifty sessions at one moment for one seat, fifty service calls for one seat,
// and two holders paying while the expiry job runs. The rows are SQL and the rest goes through PostgREST and the stand-in of the gateway,
// so this runs in the postgrest-flows job.
const worlds: World[] = [];
const world = async (n: number): Promise<World> => {
  const w = await paymentsWorld(n);
  worlds.push(w);
  return w;
};
afterAll(async () => void (await Promise.all(worlds.map((w) => w.close()))));

/** An order for the admission fee, paid at the stand-in and read back as the worker reads it. */
const paid = async (w: World, a: Applicant) => w.rt.gateway.fetchPayment(w.gateway.pay((await w.order(a, "admission_fee")).orderId).id);

describe("one free seat, fifty people", () => {
  it("gives it to one when fifty sessions confirm at one moment, and returns the money of the rest", async () => {
    const w = await world(50);
    const cell = seatCells(w, { gen: 50 }).gen!;
    offerSeats(w.applicants, cell);
    const payments = capturedPayments(w.applicants);
    runHoldsOut(w.applicants);
    setSeats(cell, 1);

    const answers = await atOnce(w.applicants.map((a, i) => `select app.confirm_seat('${a.applicationId}', '${payments[i]}');`));

    expect(answers.filter((r) => r === "allocated")).toHaveLength(1);
    expect(answers.filter((r) => r === "no_seat")).toHaveLength(49);
    expect(raceOutcome(cell, w.applicants)).toBe(oneSeatOf(50));
    settleRefunds(w.applicants);
  }, 180_000);

  it("gives it to one when fifty payments arrive at once through the service call", async () => {
    const w = await world(50);
    const cell = seatCells(w, { gen: 50 }).gen!;
    offerSeats(w.applicants, cell);
    const payments = await inTens(w.applicants, (a) => paid(w, a));
    runHoldsOut(w.applicants);
    setSeats(cell, 1);

    const answers: ApplyResult[] = await Promise.all(payments.map((p) => again(() => w.rt.api.applyPayment(p))));

    expect(answers.filter((r) => r.status === "captured")).toHaveLength(1);
    expect(answers.filter((r) => r.status === "no_seat")).toHaveLength(49);
    expect(raceOutcome(cell, w.applicants)).toBe(oneSeatOf(50));
    settleRefunds(w.applicants);
  }, 180_000);
});

describe("the expiry job beside payments", () => {
  it("takes no live hold away from somebody who is paying, and never deadlocks", async () => {
    const w = await world(6);
    const holders = w.applicants.slice(0, 2);
    const late = w.applicants.slice(2, 4);
    const waiting = w.applicants.slice(4);
    const cell = seatCells(w, { gen: 4 }).gen!;
    offerSeats([...holders, ...late], cell);
    sql(waiting.map((a) => `select app.seat_enqueue('${a.applicationId}', '${cell}', 'merit');`).join("\n"));
    const heldRows = (): string => sql(`select string_agg(id::text || ':' || status, ',' order by id) from app.seat_allocations where application_id in ('${holders[0]!.applicationId}', '${holders[1]!.applicationId}');`);
    const held = heldRows().replaceAll(":held", "");
    const payments = await inTens(holders, (a) => paid(w, a));
    // One of the other two has run out before a first pass, the other beside the payments.
    const runOut = (a: Applicant): void => void sql(`update app.seat_allocations set held_at = now() - interval '2 hours', expires_at = now() - interval '1 second' where application_id = '${a.applicationId}';`);
    const job = () => rpc(serviceKey, "svc_expire_holds", {});
    runOut(late[0]!);
    // A pass while both holders are paying: it releases the one hold that ran out and no other.
    const passes = [await job()];
    expect(seatsOf(holders)).toBe("held,held");
    runOut(late[1]!);

    // Then the job again and again, four at a time, until both payments have their answers.
    let paying = true;
    const jobs = Array.from({ length: 4 }, async () => {
      do passes.push(await job());
      while (paying);
    });
    const answers = await Promise.all(payments.map((p) => again(() => w.rt.api.applyPayment(p))));
    paying = false;
    await Promise.all(jobs);
    // The minute job comes again: what it found busy is done now.
    passes.push(await job());

    // A pass may give way after a fifth of a second of waiting (55P03); nothing else may stop one, and the last, alone, runs through.
    const stopped = passes.filter((p) => p.status !== 200).map((p) => (p.json as { code?: string }).code);
    expect(stopped.filter((code) => code !== "55P03")).toEqual([]);
    expect(passes.at(-1)!.status).toBe(200);
    expect(answers.map((r) => r.status)).toEqual(["captured", "captured"]);
    // The very rows they held are the rows that are now theirs.
    expect(heldRows()).toBe(held.split(",").map((id) => `${id}:allocated`).join(","));
    expect(seatsOf(holders)).toBe("allocated,allocated");
    expect(seatsOf(late)).toBe("released:expired,released:expired");
    expect(seatsOf(waiting)).toBe("held,held");
    expect(moneyOf(w.applicants)).toBe("payment captured=2");
  }, 60_000);
});
