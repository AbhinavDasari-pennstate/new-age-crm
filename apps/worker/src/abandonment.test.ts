import { expect, it } from "vitest";
import { runAbandonment } from "./abandonment";

const backend = (answers: { abandoned: number; tasks: number; reminders: number }[]) => {
  const calls: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push(`${url} ${new Headers(init.headers).get("authorization") ?? ""} ${String(init.body)}`);
    return Response.json(answers.shift() ?? { abandoned: 0, tasks: 0, reminders: 0 });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
};

it("asks for batches of 50 until fewer come back, and adds the counts up", async () => {
  const b = backend([{ abandoned: 50, tasks: 40, reminders: 30 }, { abandoned: 7, tasks: 7, reminders: 5 }]);
  const r = await runAbandonment({ baseUrl: "https://db.test", serviceKey: "k", fetch: b.fetch });
  expect(r).toEqual({ abandoned: 57, tasks: 47, reminders: 35 });
  const call = 'https://db.test/rest/v1/rpc/svc_abandonment_run Bearer k {"p_limit":50}';
  expect(b.calls).toEqual([call, call]);
});

it("stops after fifty batches, however many are waiting", async () => {
  const b = backend(Array.from({ length: 60 }, () => ({ abandoned: 50, tasks: 0, reminders: 0 })));
  await runAbandonment({ baseUrl: "https://db.test", serviceKey: "k", fetch: b.fetch });
  expect(b.calls).toHaveLength(50);
});
