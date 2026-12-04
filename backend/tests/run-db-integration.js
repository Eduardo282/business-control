import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyDatabaseTestEnvironment } from "./helpers/testEnvironment.js";

const env = applyDatabaseTestEnvironment();
const { ensureTestDatabase, prepareIsolatedTestDatabase } = await import("./helpers/testDatabase.js");
const { pool } = await import("../src/config/db.js");
await ensureTestDatabase(env.MYSQL_TEST_DATABASE);
try { await prepareIsolatedTestDatabase(); }
finally { await pool.end(); }

const child = spawn(process.execPath, [
  "--import", new URL("./helpers/databasePreload.js", import.meta.url).href,
  "--test", "--test-concurrency=1",
  "tests/integration/product-quote-portal.integration.test.js",
  "tests/integration/migration-safety.integration.test.js",
  "tests/integration/email-outbox.integration.test.js",
  "tests/integration/auth-session-timezone.integration.test.js",
  "tests/client-actions.test.js",
  "tests/product-registration.test.js", "tests/quote-actions.test.js",
], {
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  env,
  stdio: "inherit",
  shell: false,
});
child.on("error", (error) => { console.error(error); process.exitCode = 1; });

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
