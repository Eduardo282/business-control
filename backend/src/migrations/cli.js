import "dotenv/config";
import { runMigrations } from "./runMigrations.js";
import { logger } from "../utils/logger.js";
import { pool } from "../config/db.js";

try {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--adopt-legacy-checksums") || args.length > 1) {
    throw new Error("Usage: migrate [--adopt-legacy-checksums]");
  }
  const adoptLegacyChecksums = args.includes("--adopt-legacy-checksums");
  const applied = await runMigrations({ adoptLegacyChecksums });
  if (adoptLegacyChecksums) {
    logger.info("Legacy checksums recorded. Run migrate separately to apply pending files.");
  } else if (applied.length) {
    logger.info(`Applied migrations: ${applied.join(", ")}`);
  } else {
    logger.info("No pending migrations.");
  }
} catch (error) {
  logger.error("Migration failed", { error: error?.message || error });
  process.exitCode = 1;
} finally {
  await pool.end();
}
