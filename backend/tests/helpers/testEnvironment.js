import dotenv from "dotenv";

export function assertSafeTestDatabaseName(databaseName) {
  if (typeof databaseName !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(databaseName)
    || !/(^test_|_test$)/i.test(databaseName)) {
    throw new Error("An explicit disposable MYSQL_TEST_DATABASE starting with test_ or ending with _test is required.");
  }
  return databaseName;
}

export function createDatabaseTestEnvironment(source = process.env) {
  const database = assertSafeTestDatabaseName(source.MYSQL_TEST_DATABASE || source.E2E_MYSQL_DATABASE);
  if (!source.MYSQL_HOST || !source.MYSQL_USER) {
    throw new Error("MYSQL_HOST and MYSQL_USER must be set explicitly for database tests.");
  }
  const environment = { ...source,
    NODE_ENV: "test", MYSQL_DATABASE: database, MYSQL_TEST_DATABASE: database,
    RUN_INTEGRATION_TESTS: "true", RUN_MIGRATIONS: "false",
    JWT_SECRET: "isolated-database-test-secret",
    MASTER_PASSWORD: "isolated-database-test-master",
    SMTP_USER: "", SMTP_PASS: "", ZERO_BOUNCE_API_KEY: "", ZEROBOUNCE_API_KEY: "",
    EMAIL_WORKER_ENABLED: "false", EMAIL_OUTBOX_KEY: "e".repeat(64),
    SSL_KEY_PATH: "", SSL_CERT_PATH: "",
    CORS_ORIGIN: source.CORS_ORIGIN || "http://127.0.0.1:5173",
  };
  delete environment.NODE_OPTIONS;
  return environment;
}

export function applyDatabaseTestEnvironment() {
  const environment = createDatabaseTestEnvironment();
  delete process.env.NODE_OPTIONS;
  Object.assign(process.env, environment);
  // The application entrypoint uses dotenv/config; tests use explicit variables only.
  dotenv.config = dotenv.configDotenv = dotenv.configVault = () => ({ parsed: {} });
  return environment;
}
