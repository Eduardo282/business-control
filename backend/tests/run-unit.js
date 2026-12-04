import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createUnitEnvironment } from "./helpers/unitEnvironment.js";

// Explicitly reviewed non-DB tests only; new integration files cannot enter by glob.
const tests = [
  "auth-hardening.test.js",
  "auth-middleware.test.js",
  "auth-sessions.test.js",
  "auth-session-transactions.test.js",
  "auth-shared-limiter.test.js",
  "auth-rate-limit.test.js",
  "auth-rate-limit-graphql.test.js",
  "chat-access.test.js",
  "client-contacts-portal.test.js",
  "graphql-budget.test.js",
  "db-performance.test.js",
  "db-diagnostics.test.js",
  "clients-dynamic-import.test.js",
  "contact-repository.test.js",
  "email-delivery.test.js",
  "email-outbox.test.js",
  "migrations.test.js",
  "migration-compatibility.test.js",
  "pdf-capacity.test.js",
  "pdf-graphql.test.js",
  "pagination-forwarding.test.js",
  "sales-page.test.js",
  "product-search.test.js",
  "create-quote-usecase.test.js",
  "quote-folio.test.js",
  "quote-module-boundaries.test.js",
  "quote-usecases.test.js",
  "quote-pdf-access.test.js",
  "resolve-quote-request-status.test.js",
  "send-quote-email.test.js",
  "service-runtime.test.js",
  "test-bootstrap.test.js",
];

const child = spawn(process.execPath, [
  "--experimental-test-module-mocks",
  "--import", new URL("./helpers/unitPreload.js", import.meta.url).href,
  "--test",
  ...tests.map((file) => `tests/${file}`),
], {
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  env: createUnitEnvironment(),
  stdio: "inherit",
  shell: false,
});

child.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exitCode = code ?? 1;
});
