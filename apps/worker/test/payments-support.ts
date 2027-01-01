import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { paymentsRuntime, type PaymentsRuntime } from "@newage/core/payments";
import { startGatewayServer, type FakeGateway } from "@newage/core/payments-test-support";
import { paymentsSetup, type Applicant, type Setup } from "./payments-fixture";
import { apiUrl, holderToken, newUser, rpc, serviceKey } from "./privacy-support";
import { stackFetch } from "./support/stack";

// What the two payment integration tests share: the rows they stand on (put in as SQL, which no api function writes for a test), the local
// stand-in of the gateway, and an applicant's order made the way the web routes make it.

/** One transaction in the local stack's database, as the postgrest-flows job reaches it. Answers what was selected, one line per row. */
export function sql(text: string): string {
  return execFileSync("docker", ["exec", "-i", "supabase_db_newage", "psql", "-U", "postgres", "-d", "postgres", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-1", "-f", "-"], { input: text, encoding: "utf8" }).trim();
}

export type World = Omit<Setup, "sql"> & { rt: PaymentsRuntime; gateway: FakeGateway; close: () => Promise<void>; order: (a: Applicant, purpose?: "application_fee" | "admission_fee") => Promise<{ orderId: string; paymentId: string }> };

export async function paymentsWorld(count: number): Promise<World> {
  const holders = await Promise.all(Array.from({ length: count }, async () => newUser(`pay-${randomUUID().slice(0, 8)}@flows.example.test`)));
  const { sql: setup, ...made } = paymentsSetup(holders);
  sql(setup);
  const seed = randomBytes(16).toString("hex");
  const server = await startGatewayServer({ seed });
  const rt = paymentsRuntime(
    { PAYMENT_GATEWAY: "local", APP_ENV: "test", PAYMENT_GATEWAY_URL: server.url.replace("localhost", "127.0.0.1") /* the stand-in listens there */, SUPABASE_URL: apiUrl, SUPABASE_SERVICE_ROLE_KEY: serviceKey, SESSION_SECRET: seed },
    { fetch: stackFetch },
  )!;
  return {
    ...made, rt, gateway: server.fake, close: server.close,
    async order(a, purpose = "application_fee") {
      const started = await rpc<{ status: string; payment_id: string; amount_paise: number }>(holderToken(a.holderId), "start_payment", { p_application_id: a.applicationId, p_purpose: purpose });
      if (started.json?.status !== "ready") throw new Error(`the payment was not started: ${JSON.stringify(started.json)}`);
      const order = await rt.gateway.createOrder(started.json.amount_paise, started.json.payment_id.replaceAll("-", ""));
      await rt.api.attachOrder(started.json.payment_id, order.id);
      return { orderId: order.id, paymentId: started.json.payment_id };
    },
  };
}
