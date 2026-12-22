// Run by exit-on-rejection.test.ts in a child process, because ending on an unhandled rejection is something a whole process does.
// It starts observability the way the named service does, keeps the process alive the way a running service is kept alive, and
// drops a rejected promise that carries a person.
import { initServerObservability } from "../node";

const service = process.argv[2] === "worker" ? "worker" : "web";
initServerObservability({ NEWAGE_ENV: "staging", COLLEGE_ID: "demo", TRACES: "off", ...(process.env.GLITCHTIP_DSN ? { GLITCHTIP_DSN: process.env.GLITCHTIP_DSN } : {}) }, service);

setInterval(() => undefined, 1_000);
void Promise.reject(new RangeError(process.env.PII_PAYLOAD));
// A service that is still running after this long did not end by itself: it is ended here, with 0.
setTimeout(() => process.exit(0), 8_000);
