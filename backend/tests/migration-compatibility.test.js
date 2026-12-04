import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { isCompatibleLegacyColumn } from "../src/migrations/legacyCompatibility.js";
import { splitSqlStatements } from "../src/migrations/splitSqlStatements.js";

const directory = new URL("../sql/migrations/", import.meta.url);
const duplicateColumn = { code: "ER_DUP_FIELDNAME" };
const hash = (sql) => createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
const fixtures = [
  ["001_add_product_type.sql", [[0, "products", "product_type", "varchar(20)", "YES", "PRODUCT"]]],
  ["002_quote_item_discount_columns.sql", [
    [0, "quote_items", "base_unit_price", "decimal(10,2)", "YES", null],
    [1, "quote_items", "discount", "decimal(5,2)", "NO", "0.00"],
  ]],
  ["004_add_is_deleted_admin_to_quotes.sql", [[0, "quotes", "is_deleted_admin", "tinyint", "YES", "0"]]],
  ["006_add_is_deleted_portal_to_quotes.sql", [[0, "quotes", "is_deleted_portal", "tinyint", "YES", "0"]]],
  ["007_add_product_folio.sql", [[0, "products", "folio", "varchar(30)", "YES", null]]],
  ["008_add_product_update_metadata.sql", [
    [0, "products", "update_version", "int", "NO", "1"],
    [1, "products", "created_at", "timestamp", "NO", "CURRENT_TIMESTAMP", "DEFAULT_GENERATED"],
    [2, "products", "updated_at", "timestamp", "NO", "CURRENT_TIMESTAMP", "DEFAULT_GENERATED on update CURRENT_TIMESTAMP"],
  ]],
  ["009_add_product_category_type.sql", [[1, "product_categories", "product_type", "varchar(20)", "YES", null]]],
  ["011_add_quote_registration_state.sql", [[0, "quotes", "is_registered", "tinyint", "NO", "1"]]],
  ["012_add_quote_registered_at.sql", [[0, "quotes", "registered_at", "datetime", "YES", null]]],
  ["016_add_quote_email_sent_at.sql", [[0, "quotes", "email_sent_at", "datetime", "YES", null]]],
  ["017_add_quote_portal_responded_at.sql", [[0, "quotes", "portal_responded_at", "datetime", "YES", null]]],
  ["020_add_quote_contact_request_origin.sql", [[0, "quotes", "is_contact_requested", "tinyint(1)", "NO", "0"]]],
  ["021_add_notification_dismissed_to_quotes.sql", [[0, "quotes", "notification_dismissed", "tinyint(1)", "NO", "0"]]],
  ["022_soft_delete_clients.sql", [[0, "clients", "is_deleted", "tinyint", "NO", "0"]]],
  ["023_soft_delete_contacts.sql", [[0, "client_contacts", "is_deleted", "tinyint", "NO", "0"]]],
  ["024_add_quote_and_sale_client_contact_snapshots.sql", [
    [0, "quotes", "client_name", "varchar(180)", "YES", null],
    [1, "quotes", "contact_name", "varchar(120)", "YES", null],
    [2, "sales", "client_name", "varchar(180)", "YES", null],
    [3, "sales", "contact_name", "varchar(120)", "YES", null],
  ]],
];
const migrations = new Map(await Promise.all((await readdir(directory)).filter((name) => name.endsWith(".sql"))
  .map(async (name) => {
    const sql = await readFile(new URL(name, directory), "utf8");
    return [name, { name, checksum: hash(sql), statements: splitSqlStatements(sql), sql }];
  })));
const cases = fixtures.flatMap(([name, columns]) => columns.map(([index, table, column, type, nullable, defaultValue, extra = ""]) => ({
  migration: migrations.get(name), index, table, column,
  metadata: { COLUMN_TYPE: type, IS_NULLABLE: nullable, COLUMN_DEFAULT: defaultValue, EXTRA: extra,
    ...(type.startsWith("varchar(") ? { CHARACTER_SET_NAME: "utf8mb4", COLLATION_NAME: "utf8mb4_unicode_ci",
      TABLE_CHARACTER_SET: "utf8mb4", TABLE_COLLATION: "utf8mb4_unicode_ci" } : {}),
  },
})));

async function check(entry, metadata = entry.metadata) {
  let queries = 0;
  const connection = { async query(sql, params) {
    queries++;
    assert.match(sql, /FROM information_schema\.COLUMNS c/);
    assert.match(sql, /WHERE c\.TABLE_SCHEMA = DATABASE\(\)/);
    assert.match(sql, /c\.TABLE_NAME = \?\s+AND c\.COLUMN_NAME = \?/);
    assert.deepEqual(params, [entry.table, entry.column]);
    return [[metadata]];
  } };
  const result = await isCompatibleLegacyColumn(connection, entry.migration,
    entry.migration.statements[entry.index], duplicateColumn);
  assert.equal(queries, 1);
  return result;
}

test("every historical ADD COLUMN has a pinned, metadata-checked compatibility entry", async (t) => {
  assert.equal(fixtures.length, 16);
  assert.equal(cases.length, 22);
  const historicalNames = new Set(fixtures.map(([name]) => name));
  const additions = [...migrations.values()].filter((migration) => historicalNames.has(migration.name)).flatMap((migration) => migration.statements
    .map((statement, index) => ({ migration, statement, index }))
    .filter(({ statement }) => /^ALTER TABLE \w+\s+ADD COLUMN /.test(statement)));
  assert.deepEqual(additions.map(({ migration, index }) => `${migration.name}:${index}`).sort(),
    cases.map(({ migration, index }) => `${migration.name}:${index}`).sort());
  for (const entry of cases) {
    await t.test(`${entry.migration.name}:${entry.index}`, async () => assert.equal(await check(entry), true));
  }
});

test("only exact original statements and normalized-LF file checksums are accepted", async () => {
  const entry = cases[0];
  const { migration, index } = entry;
  const statement = migration.statements[index];
  const noQuery = { query() { assert.fail("Untrusted migration must not query metadata"); } };
  for (const changed of [
    { ...migration, checksum: "0".repeat(64) },
    { ...migration, checksum: hash(migration.sql + "\n-- changed") },
    { ...migration, name: "999_future.sql" },
    { ...migration, name: "toString" },
    { ...migration, checksum: undefined },
    { ...migration, statements: [] },
    { ...migration, statements: undefined },
  ]) assert.equal(await isCompatibleLegacyColumn(noQuery, changed, statement, duplicateColumn), false);
  for (const changed of [statement + " ", statement + ";", statement.replace("VARCHAR(20)", "VARCHAR(30)"),
    statement.replace("products", "clients"), statement.replace("  ADD", " ADD")]) {
    assert.equal(await isCompatibleLegacyColumn(noQuery, { ...migration, statements: [changed] }, changed, duplicateColumn), false);
  }
  for (const separator of ["\n", "\r\n"]) {
    const sql = migration.sql.replace(/\r\n/g, "\n").replace(/\n/g, separator);
    assert.equal(await check({ ...entry, migration: { ...migration, checksum: hash(sql), statements: splitSqlStatements(sql) } }), true);
  }
});

test("duplicate index, table, data and message-only errors are never compatible", async () => {
  const { migration, index } = cases[0];
  const connection = { query() { assert.fail("Wrong error code must not query metadata"); } };
  for (const error of [undefined, {}, { message: "Duplicate column name 'product_type'" },
    { errno: 1060 }, ...["ER_DUP_KEYNAME", "ER_TABLE_EXISTS_ERROR", "ER_DUP_ENTRY", "ER_PARSE_ERROR"]
      .map((code) => ({ code, message: "Duplicate column name 'product_type'" }))]) {
    assert.equal(await isCompatibleLegacyColumn(connection, migration, migration.statements[index], error), false);
  }
  for (const current of migrations.values()) {
    for (const statement of current.statements.filter((sql) => !/^ALTER TABLE \w+\s+ADD COLUMN /.test(sql))) {
      assert.equal(await isCompatibleLegacyColumn(connection, current, statement, duplicateColumn), false, statement);
    }
  }
});

test("type, nullability, default and extra mismatches fail closed for every column", async () => {
  for (const entry of cases) {
    const variants = [
      { COLUMN_TYPE: "text" },
      { COLUMN_TYPE: `${entry.metadata.COLUMN_TYPE} unsigned` },
      { IS_NULLABLE: "UNKNOWN" },
      { COLUMN_DEFAULT: "unexpected" },
      { EXTRA: "auto_increment" },
      { EXTRA: "STORED GENERATED" },
      { EXTRA: "VIRTUAL GENERATED" },
      { EXTRA: "INVISIBLE" },
    ];
    for (const change of variants) assert.equal(await check(entry, { ...entry.metadata, ...change }), false);
    for (const key of Object.keys(entry.metadata)) {
      const missing = { ...entry.metadata };
      delete missing[key];
      assert.equal(await check(entry, missing), false);
    }
    if (entry.metadata.COLUMN_TYPE !== "timestamp") {
      assert.equal(await check(entry, { ...entry.metadata, IS_NULLABLE: entry.metadata.IS_NULLABLE === "YES" ? "NO" : "YES" }), false);
      assert.equal(await check(entry, { ...entry.metadata, EXTRA: "DEFAULT_GENERATED" }), false);
    }
  }
});

test("only integer display widths are ignored, not size, precision, sign or zerofill", async () => {
  for (const entry of cases.filter(({ metadata }) => /^(tinyint|int)/.test(metadata.COLUMN_TYPE))) {
    const type = entry.metadata.COLUMN_TYPE.replace(/\(\d+\)/, "");
    for (const value of [type, `${type}(1)`, `${type}(11)`]) {
      assert.equal(await check(entry, { ...entry.metadata, COLUMN_TYPE: value }), true);
    }
    for (const value of [`${type}(11) unsigned`, `${type}(11) zerofill`, "bigint"]) {
      assert.equal(await check(entry, { ...entry.metadata, COLUMN_TYPE: value }), false);
    }
  }
  for (const [type, mismatch] of [["varchar(20)", "varchar(30)"], ["decimal(10,2)", "decimal(10,3)"],
    ["decimal(5,2)", "decimal(6,2)"], ["datetime", "datetime(6)"], ["timestamp", "timestamp(6)"]]) {
    const entry = cases.find(({ metadata }) => metadata.COLUMN_TYPE === type);
    assert.equal(await check(entry, { ...entry.metadata, COLUMN_TYPE: mismatch }), false);
  }
});

test("text columns must match the charset and collation inherited from their table", async () => {
  for (const entry of cases.filter(({ metadata }) => metadata.COLUMN_TYPE.startsWith("varchar("))) {
    for (const change of [
      { CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_general_ci" },
      { CHARACTER_SET_NAME: "utf8mb3" },
      { COLLATION_NAME: "utf8mb4_bin" },
      { TABLE_CHARACTER_SET: "latin1" },
      { TABLE_COLLATION: "utf8mb4_0900_ai_ci" },
      { CHARACTER_SET_NAME: "", TABLE_CHARACTER_SET: "" },
      { COLLATION_NAME: "", TABLE_COLLATION: "" },
    ]) assert.equal(await check(entry, { ...entry.metadata, ...change }), false);
    assert.equal(await check(entry, { ...entry.metadata,
      COLLATION_NAME: "utf8mb4_0900_ai_ci", TABLE_COLLATION: "utf8mb4_0900_ai_ci" }), true);
  }
});

test("008 allows its explicit nullable baseline variant and MySQL timestamp metadata encodings", async () => {
  for (const entry of cases.filter(({ metadata }) => metadata.COLUMN_TYPE === "timestamp")) {
    const onUpdate = entry.column === "updated_at";
    for (const nullable of ["YES", "NO"]) {
      for (const timestamp of ["CURRENT_TIMESTAMP", "current_timestamp()", "current_timestamp(0)"]) {
        for (const generated of ["", "DEFAULT_GENERATED"]) {
          const extra = [generated, onUpdate ? `on update ${timestamp}` : ""].filter(Boolean).join(" ");
          assert.equal(await check(entry, { ...entry.metadata, IS_NULLABLE: nullable, COLUMN_DEFAULT: timestamp, EXTRA: extra }), true);
        }
      }
    }
    for (const value of [null, "CURRENT_TIMESTAMP(6)", "NOW()", "'CURRENT_TIMESTAMP'"]) {
      assert.equal(await check(entry, { ...entry.metadata, COLUMN_DEFAULT: value }), false);
    }
    for (const extra of [onUpdate ? "DEFAULT_GENERATED" : "on update CURRENT_TIMESTAMP", "on update CURRENT_TIMESTAMP(6)"]) {
      assert.equal(await check(entry, { ...entry.metadata, EXTRA: extra }), false);
    }
  }
});

test("missing or ambiguous metadata fails closed and query errors propagate unchanged", async () => {
  const { migration, index, metadata } = cases[0];
  for (const rows of [[], [metadata, metadata]]) {
    assert.equal(await isCompatibleLegacyColumn({ query: async () => [rows] }, migration,
      migration.statements[index], duplicateColumn), false);
  }
  const failure = new Error("Metadata access denied");
  await assert.rejects(isCompatibleLegacyColumn({ query: async () => { throw failure; } }, migration,
    migration.statements[index], duplicateColumn), (error) => error === failure);
});
