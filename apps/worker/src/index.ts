import { rpc } from "@newage/core/auth";
import { documentsRuntime, runDocumentScan } from "@newage/core/documents";
import { ABANDONMENT_EVERY_MS, runAbandonment } from "./abandonment";
import { messagingRuntime } from "@newage/core/messaging";
import { initServerObservability } from "@newage/core/observability-node";
import { paymentsRuntime } from "@newage/core/payments";
import { createAlertWatcher } from "./audit-alerts";
import { auditShipper, startAuditShipper } from "./audit-ship";
import { runJob } from "./jobs";
import { startMessagingLoop } from "./messaging-loop";
import { OVERVIEW_REFRESH_EVERY_MS, overviewTick, runOverviewRefresh } from "./overview-refresh";
import { startPaymentJobs } from "./payments";
import { runPrivacyPurge } from "./privacy-purge";
import { startSeatJobs } from "./seats";

// Logs, traces and error tracking start here (blueprint 1.1); every line goes through the logger: counts only, never a name or a contact.
const obs = initServerObservability(process.env, "worker");
const [name, on] = process.argv.slice(2);

if (name) {
  // `worker turning18 [YYYY-MM-DD]` runs the daily turning-18 job once and exits. The scheduler (a daily cron) calls it; the date
  // is for a catch-up run.
  await runJob(name, process.env, on)
    .then(async (r) => {
      if ("usage" in r) {
        obs.log.warn("worker.usage", { outcome: "refused" });
        process.exitCode = 2;
      } else {
        obs.log.info("turning18.opened", { count: r.result.casesOpened });
        obs.log.info("turning18.reminders", { count: r.result.reminders });
        obs.log.info("turning18.erased", { count: r.result.erased });
        obs.log.info("turning18.queued", { count: r.result.queued });
      }
      await obs.flush();
    })
    .catch(async (e: unknown) => {
      obs.log.error("turning18.failed", { err: e });
      obs.reportError(e);
      process.exitCode = 1;
      await obs.flush();
    });
} else {
  // With no job name, the worker is the service: the messaging loop (R1-M10). Off until a provider is configured, and none can be yet
  // (MESSAGING_PROVIDER is unset or "none" everywhere but dev and test). A value that is not a provider this build knows stops the
  // worker, so a typo cannot pass for "off".
  let jobs = 0;
  try {
    const runtime = await messagingRuntime(process.env);
    if (runtime) {
      startMessagingLoop({ runtime, log: obs.log });
      jobs += 1;
    } else {
      obs.log.info("messaging.off");
    }
  } catch (err) {
    obs.log.error("messaging.config_invalid", { err });
    await obs.flush();
    process.exit(1);
  }
  // Online payment (R2-M6): off until a gateway is configured (PAYMENT_GATEWAY). A wrong setting stops the worker, like the messaging one.
  try {
    const payments = paymentsRuntime(process.env);
    if (payments) {
      startPaymentJobs({ runtime: payments, log: obs.log });
      jobs += 3;
    } else {
      obs.log.info("payments.off");
    }
  } catch (err) {
    obs.log.error("payments.config_invalid", { err });
    await obs.flush();
    process.exit(1);
  }
  // The daily audit copy (R1-M4), on staging and production. A missing setting stops the worker, like a wrong messaging setting.
  try {
    const shipper = await auditShipper(process.env);
    if (shipper) {
      startAuditShipper({ ...shipper, log: obs.log });
      jobs += 1;
    }
  } catch (err) {
    obs.log.error("audit_ship.config_invalid", { err });
    await obs.flush();
    process.exit(1);
  }
  // The privacy purge (R1-M12). The database decides what is due; running it every hour is safe and means a notice that is waiting for its
  // sender goes out within the hour. It needs the database address and the service key; without them the job is not registered.
  const baseUrl = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (baseUrl && serviceKey) {
    jobs += 1;
    const tick = (): void => {
      runPrivacyPurge({ baseUrl, serviceKey }).then(
        // Counts only: no reference, no name, no contact reaches the log.
        (r) => obs.log.info("privacy-purge.done", { deleted: r.deleted_by_retention + r.deleted_by_erasure, queued: r.queued_notices, held: r.skipped_for_hold, left: r.notices_left }),
        (e: unknown) => obs.log.error("privacy-purge.failed", { error: e instanceof Error ? e.name : "error" }),
      );
    };
    tick();
    setInterval(tick, 3_600_000);

    // Assignment, every minute, a hundred leads at a time. A run that short holds its locks for a few hundredths of a second, so when
    // a run and a person want each other's locks the run has given up (20261221200102) long before the database would abort either.
    jobs += 1;
    const assignWaiting = async (): Promise<number> => {
      let count = 0;
      for (let batch = 0; batch < 50; batch += 1) {
        const n = await rpc<number>({ baseUrl, apiKey: serviceKey, token: serviceKey }, "svc_run_assignment", { p_limit: 100 });
        count += n;
        if (n < 100) break;
      }
      return count;
    };
    const assign = (): void => {
      assignWaiting().then(
        (count) => obs.log.info("assignment.done", { count }),
        () => obs.log.error("assignment.failed"),
      );
    };
    assign();
    setInterval(assign, 60_000);

    // Abandonment recovery (R2-M3), every 15 minutes. Two runs at once are safe: the database gives each draft to one of them.
    jobs += 1;
    const recover = (): void => {
      runAbandonment({ baseUrl, serviceKey }).then(
        (r) => {
          obs.log.info("abandonment.drafts", { count: r.abandoned });
          obs.log.info("abandonment.tasks", { count: r.tasks });
          obs.log.info("abandonment.reminders", { count: r.reminders });
        },
        (e: unknown) => obs.log.error("abandonment.failed", { error: e instanceof Error ? e.name : "error" }),
      );
    };
    recover();
    setInterval(recover, ABANDONMENT_EVERY_MS);

    // The Overview's snapshot (R1-M15), every 15 minutes. A refresh still running when the next is due is left to finish.
    jobs += 1;
    const refresh = overviewTick(
      () => runOverviewRefresh({ baseUrl, serviceKey }),
      (r) => obs.log.info("overview-refresh.done", { rows: r.rows, ms: r.ms }),
      (e: unknown) => obs.log.error("overview-refresh.failed", { error: e instanceof Error ? e.name : "error" }),
    );
    refresh();
    setInterval(refresh, OVERVIEW_REFRESH_EVERY_MS);
  }
  // Seats (R2-M9): holds run out and freed seats move on every minute, and the nightly seat check runs once a day. Both need only the
  // database, so they run with no gateway too.
  if (baseUrl && serviceKey) {
    jobs += 2;
    startSeatJobs({ baseUrl, serviceKey, log: obs.log });
  }
  // The on-call path (R1-M13): once a minute, the alert rows the audit log wrote since the last look become log lines the cloud's alarm counts. A read that
  // fails is logged and tried again the next minute from the same place, so no alert is skipped.
  if (baseUrl && serviceKey) {
    jobs += 1;
    const watch = createAlertWatcher({ baseUrl, serviceKey, log: obs.log });
    const look = (): void => {
      watch().catch((e: unknown) => obs.log.error("audit-alerts.failed", { error: e instanceof Error ? e.name : "error" }));
    };
    look();
    setInterval(look, 60_000);
  }
  // The document scan (R2-M4), every 10 seconds. There is no store or scanner outside dev and test yet, so it is off there.
  if (baseUrl && serviceKey) {
    const documents = documentsRuntime(process.env);
    if (documents) {
      jobs += 1;
      const scan = overviewTick(
        () => runDocumentScan({ ...documents, baseUrl, serviceKey, log: obs.log }),
        ({ clean, infected, refused, error: errored, waiting, failed, deleted }) => {
          if (clean + infected + refused + errored + failed + deleted > 0) obs.log.info("documents.scan_done", { clean, infected, refused, errored, waiting, failed, deleted });
        },
        (err: unknown) => obs.log.error("documents.scan_failed", { err }),
      );
      scan();
      setInterval(scan, 10_000);
    } else {
      obs.log.info("documents.off");
    }
  }
  obs.log.info("worker.started", { count: jobs });
}
