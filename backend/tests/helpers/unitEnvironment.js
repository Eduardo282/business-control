export function createUnitEnvironment(source = process.env) {
  const environment = {};
  // Keep only OS/runtime essentials, never application secrets or NODE_OPTIONS.
  for (const [key, value] of Object.entries(source)) {
    if (/^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|HOME|USERPROFILE|TEMP|TMP|TMPDIR|CI)$/i.test(key)) {
      environment[key] = value;
    }
  }
  return {
    ...environment,
    NODE_ENV: "test",
    TZ: "UTC",
    LOG_LEVEL: "error",
    MYSQL_HOST: "127.0.0.1",
    MYSQL_PORT: "1",
    MYSQL_USER: "unit_tests_no_database",
    MYSQL_PASSWORD: "",
    MYSQL_DATABASE: "unit_tests_no_database",
    JWT_SECRET: "isolated-unit-test-secret",
    RUN_MIGRATIONS: "false",
    EMAIL_WORKER_ENABLED: "false",
    EMAIL_OUTBOX_KEY: "",
    RUN_INTEGRATION_TESTS: "false",
    RUN_POLICY_REMOVAL_DB_TESTS: "false",
  };
}
