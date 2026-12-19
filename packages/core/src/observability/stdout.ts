// The only place a service writes to the process. On ECS the awslogs driver sends each line of stdout to the CloudWatch log
// group of the service (infra/src/service.ts), where it is kept 365 days and archived to S3 (infra/src/observability.ts).
// Everything that reaches this function has already been through the logger or the log drain collector, so it holds ids and
// numbers only (no-raw-output.test.ts fails when any other code writes to the process).
export const stdoutSink = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
