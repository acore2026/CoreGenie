import { generate } from "./collect.ts";
try {
  await generate();
} catch (error) {
  // Never log provider payloads, raw news, or credentials from the scheduled job.
  console.error(
    "[insights] daily collection failed",
    error instanceof Error ? error.name : "unknown",
    error && typeof error === "object" && "status" in error ? error.status : ""
  );
  process.exitCode = 1;
}
