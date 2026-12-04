import { createDatabaseTestEnvironment } from "../../backend/tests/helpers/testEnvironment.js";
import { spawn } from "node:child_process";

const isWindows = process.platform === "win32";
const command = isWindows ? "pnpm.cmd" : "pnpm";
const args = ["exec", "playwright", "test", "tests/e2e/quote-to-portal.spec.js", "--project=chromium", "--trace", "on"];

const env = {
  ...createDatabaseTestEnvironment(),
  NODE_ENV: "test",
  PLAYWRIGHT_START_SERVERS: "true",
  E2E_REAL_FLOW: "true",
  E2E_USE_TEST_DATABASE: "true",
  E2E_BACKEND_PORT: process.env.E2E_BACKEND_PORT || "4100",
  E2E_FRONTEND_PORT: process.env.E2E_FRONTEND_PORT || "5174",
  E2E_BASE_URL: process.env.E2E_BASE_URL || "http://127.0.0.1:5174",
  E2E_API_URL: process.env.E2E_API_URL || "http://127.0.0.1:4100/graphql",
  E2E_ADMIN_EMAIL: process.env.E2E_ADMIN_EMAIL || "admin@businesscontrol.test",
  E2E_ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD || "Admin123*",
  E2E_PORTAL_EMAIL: process.env.E2E_PORTAL_EMAIL || "portal-contact@businesscontrol.test",
  E2E_PORTAL_PASSWORD: process.env.E2E_PORTAL_PASSWORD || "Password123*",
};

const child = spawn(command, args, {
  cwd: process.cwd(),
  env,
  stdio: "inherit",
  shell: isWindows,
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
child.on("error", (error) => { console.error(error); process.exitCode = 1; });
