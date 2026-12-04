import mysql from "mysql2/promise";
import fs from "fs/promises";
import { pool } from "../../src/config/db.js";
import { assertSafeTestDatabaseName } from "./testEnvironment.js";
import { splitSqlStatements } from "../../src/migrations/splitSqlStatements.js";
import { runMigrations } from "../../src/migrations/runMigrations.js";

export { assertSafeTestDatabaseName } from "./testEnvironment.js";
export const TEST_DATABASE_NAME = process.env.MYSQL_TEST_DATABASE;
export const TEST_ADMIN_EMAIL = "admin@businesscontrol.test";
export const TEST_ADMIN_PASSWORD = "Admin123*";
export const TEST_PORTAL_EMAIL = "portal-contact@businesscontrol.test";
export const TEST_PORTAL_PASSWORD = "Password123*";

const ADMIN_PASSWORD_HASH = "$2a$10$/2bZf8v74shgLeu4bShB5.5R5JJdkIRtCGhJSDFbnZr6RaXqxaLQu";
const PORTAL_PASSWORD_HASH = "$2a$10$xIzfSV1VMZV32R5i6QS2M./uI2LTVCtkFS5r2rOJ1wXOYagwH7QGu";

export async function ensureTestDatabase(databaseName = TEST_DATABASE_NAME) {
  const safeDatabase = assertSafeTestDatabaseName(databaseName);
  if (!process.env.MYSQL_HOST || !process.env.MYSQL_USER) {
    throw new Error("MYSQL_HOST and MYSQL_USER must be set explicitly for database tests.");
  }
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    multipleStatements: false,
  });

  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDatabase.replace(/`/g, "``")}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await connection.end();
  }

  return safeDatabase;
}

export async function resetTestDatabase(queryRunner = pool) {
  const expected = assertSafeTestDatabaseName(process.env.MYSQL_TEST_DATABASE);
  if (process.env.NODE_ENV !== "test" || process.env.RUN_INTEGRATION_TESTS !== "true"
    || process.env.MYSQL_DATABASE !== expected) {
    throw new Error("Database reset requires an explicit, matching test environment.");
  }
  const ownsConnection = typeof queryRunner.getConnection === "function";
  const connection = ownsConnection ? await queryRunner.getConnection() : queryRunner;
  try {
    const [[{ db }]] = await connection.query("SELECT DATABASE() AS db");
    if (db !== expected) throw new Error("Refusing to reset a connection to a different database.");
    const [tables] = await connection.query("SHOW TABLES");
    // Foreign-key settings and all DDL must use the same physical connection.
    await connection.query("SET FOREIGN_KEY_CHECKS = 0");
    try {
      for (const row of tables) {
        const table = String(Object.values(row)[0]).replace(/`/g, "``");
        await connection.query(`DROP TABLE IF EXISTS \`${table}\``);
      }
    } finally {
      await connection.query("SET FOREIGN_KEY_CHECKS = 1");
    }
    const baseline = await fs.readFile(new URL("../../sql/baseline.sql", import.meta.url), "utf8");
    for (const statement of splitSqlStatements(baseline)) await connection.query(statement);
    await runMigrations({ connection });
  } finally {
    if (ownsConnection) connection.release();
  }
}

export async function seedTestActors(queryRunner = pool) {
  await queryRunner.query("INSERT INTO roles (name) VALUES ('ADMIN'), ('VENTAS'), ('SOPORTE'), ('CONTACTO')");

  const [adminRoleRows] = await queryRunner.query("SELECT id FROM roles WHERE name = 'ADMIN' LIMIT 1");
  const adminRoleId = adminRoleRows[0].id;

  const [adminResult] = await queryRunner.query(
    `INSERT INTO users (role_id, full_name, email, telefono, password_hash)
     VALUES (?, ?, ?, ?, ?)`,
    [adminRoleId, "Integration Admin", TEST_ADMIN_EMAIL, "555-0000", ADMIN_PASSWORD_HASH],
  );

  const adminUserId = adminResult.insertId;

  const [clientResult] = await queryRunner.query(
    `INSERT INTO clients (created_by_user_id, business_name, rfc, email1, celular, telefono, codigo_postal, ciudad)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      adminUserId,
      "Integration Client S.A.",
      "XAXX010101000",
      "client@businesscontrol.test",
      "555-1111",
      "555-2222",
      "44100",
      "Guadalajara",
    ],
  );

  const clientId = clientResult.insertId;

  const [contactResult] = await queryRunner.query(
    `INSERT INTO client_contacts (client_id, full_name, email, phone, position_title, has_portal_access, portal_password_hash)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
    [clientId, "Integration Portal Contact", TEST_PORTAL_EMAIL, "555-3333", "QA Contact", PORTAL_PASSWORD_HASH],
  );

  return {
    adminUserId,
    adminEmail: TEST_ADMIN_EMAIL,
    adminPassword: TEST_ADMIN_PASSWORD,
    clientId,
    contactId: contactResult.insertId,
    portalEmail: TEST_PORTAL_EMAIL,
    portalPassword: TEST_PORTAL_PASSWORD,
  };
}

export async function prepareIsolatedTestDatabase() {
  await resetTestDatabase();
  return seedTestActors();
}
