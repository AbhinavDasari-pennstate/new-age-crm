// Run by glitchtip-event.int.test.ts in a child process, because local variables, request data and the SDK's global handlers
// belong to a whole process. Which part of the product it plays is the first argument: web, worker or browser. The mode is
// the second: "ours" starts it the way the product does; "raw" starts the Sentry SDK with its personal-data features ON,
// which is the control that proves the test can see a leak.
import * as SentryBrowser from "@sentry/browser";
import * as Sentry from "@sentry/node";
import { createServer } from "node:http";
import { initBrowserObservability } from "../browser";
import { META_NAME } from "../browser-config";
import { onServerRequestError } from "../next-hooks";
import { initServerObservability, resetServerObservabilityForTests, type ServerObservability } from "../node";

const [role, mode] = process.argv.slice(2) as ["web" | "worker" | "browser", "ours" | "raw"];
const payload = JSON.parse(process.env.PII_PAYLOAD ?? "{}") as { name: string; phone: string; email: string; dob: string; whatsapp: string; token: string };
const dsn = process.env.GLITCHTIP_DSN!;

// Everything an application, or a library, might attach to an event on its own.
function attachPersonalData(): void {
  Sentry.setUser({ id: payload.phone, email: payload.email, username: payload.name, ip_address: "203.0.113.9" });
  Sentry.setExtra("body", payload.whatsapp);
  Sentry.setContext("form", { name: payload.name, dob: payload.dob });
  Sentry.setTag("phone", payload.phone);
  Sentry.addBreadcrumb({ category: "console", message: payload.whatsapp, data: { email: payload.email } });
  Sentry.getCurrentScope().setSDKProcessingMetadata({
    normalizedRequest: { method: "POST", url: `https://college.example/api/v1/enquiry/start?phone=${payload.phone}`, headers: { cookie: `na_typed=${payload.token}` }, data: payload },
  });
}

// A function with the person in its local variables, which throws.
function saveEnquiry(body: typeof payload): never {
  const phone = body.phone;
  const email = body.email;
  const fullName = body.name;
  if (phone && email && fullName) throw new Error(`Could not save ${fullName} ${phone} ${email} born ${body.dob}`);
  throw new Error("unreachable");
}

let obs: ServerObservability | undefined;

function startSdk(): void {
  if (mode === "raw") {
    Sentry.init({
      dsn,
      // The SDK's own defaults (dataCollection collects everything), with local variables on.
      includeLocalVariables: true,
      integrations: [Sentry.localVariablesIntegration({ captureAllExceptions: true }), Sentry.requestDataIntegration({ include: { data: true, cookies: true, headers: true, ip: true } })],
    });
    return;
  }
  obs = initServerObservability({ GLITCHTIP_DSN: dsn, NEWAGE_ENV: "staging", COLLEGE_ID: "demo", RELEASE: "sha-abc1234", TRACES: "off" }, role === "worker" ? "worker" : "web", { sink: () => undefined });
}

async function main(): Promise<void> {
  if (role === "browser") {
    // The browser SDK as the page starts it, here in Node with a page-shaped object, so the same options and scrubber run.
    const win = { document: { querySelector: (sel: string) => (sel.includes(META_NAME) ? { getAttribute: () => JSON.stringify({ dsn, environment: "staging", release: "sha-abc1234", collegeId: "demo" }) } : null) }, location: { href: `https://college.example/enquire?phone=${payload.phone}&email=${payload.email}#x` } };
    if (mode === "raw") SentryBrowser.init({ dsn });
    else if (!initBrowserObservability(win)) throw new Error("browser error tracking did not start");
    SentryBrowser.setUser({ id: payload.phone, email: payload.email, username: payload.name });
    SentryBrowser.setExtra("body", payload.whatsapp);
    SentryBrowser.addBreadcrumb({ category: "ui.click", message: payload.name });
    try {
      saveEnquiry(payload);
    } catch (e) {
      SentryBrowser.captureException(e);
    }
    await SentryBrowser.flush(3000);
    return;
  }

  startSdk();
  // The local variables integration attaches its debugger in a worker thread, a moment after start-up.
  if (mode === "raw") await new Promise((r) => setTimeout(r, 1500));
  attachPersonalData();

  if (role === "web") {
    // A request with a body, served by a handler that fails: what Next reports through onRequestError.
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as typeof payload;
        try {
          saveEnquiry(body);
        } catch (e) {
          if (mode === "raw") Sentry.captureException(e);
          else onServerRequestError(e, { path: `/api/v1/enquiry/start?phone=${body.phone}`, method: "POST", headers: { cookie: body.token } }, { routerKind: "App Router", routePath: "/api/v1/enquiry/start", routeType: "route", renderSource: "react-server-components" });
        }
        res.end("failed");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    await fetch(`http://127.0.0.1:${port}/api/v1/enquiry/start?phone=${payload.phone}`, { method: "POST", headers: { "content-type": "application/json", cookie: `na_typed=${payload.token}` }, body: JSON.stringify(payload) });
    server.close();
  } else {
    // A job that fails.
    try {
      saveEnquiry(payload);
    } catch (e) {
      if (mode === "raw") Sentry.captureException(e);
      else obs!.reportError(e);
    }
  }
  await Sentry.flush(3000);
  resetServerObservabilityForTests();
}

main().then(() => process.exit(0), () => process.exit(1));
