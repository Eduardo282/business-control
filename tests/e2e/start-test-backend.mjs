import { fileURLToPath } from "node:url";
import { applyDatabaseTestEnvironment } from "../../backend/tests/helpers/testEnvironment.js";

applyDatabaseTestEnvironment();
const databaseName = process.env.MYSQL_TEST_DATABASE;

process.env.NODE_ENV = "test";
process.env.RUN_INTEGRATION_TESTS = "true";
process.env.RUN_MIGRATIONS = "false";
process.env.MYSQL_DATABASE = databaseName;
process.env.JWT_SECRET = process.env.JWT_SECRET || "e2e-test-secret";
process.env.PORT = process.env.PORT || "4000";
process.env.CORS_ORIGIN = process.env.CORS_ORIGIN || "http://127.0.0.1:5173";

const { ensureTestDatabase, prepareIsolatedTestDatabase } = await import("../../backend/tests/helpers/testDatabase.js");

await ensureTestDatabase(databaseName);
await prepareIsolatedTestDatabase();
process.chdir(fileURLToPath(new URL("../../backend/", import.meta.url)));
await import("../../backend/src/index.js");
