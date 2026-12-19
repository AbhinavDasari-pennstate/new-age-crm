import { runJob } from "./jobs";

// `worker turning18 [YYYY-MM-DD]` runs the daily turning-18 job once and exits. The scheduler (a daily cron) calls it; the
// date is for a catch-up run. No other jobs exist yet.
const [name, on] = process.argv.slice(2);
runJob(name, process.env, on)
  .then((line) => {
    console.log(line);
    process.exitCode = line.startsWith("usage") ? 2 : 0;
  })
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : "the job failed");
    process.exitCode = 1;
  });
