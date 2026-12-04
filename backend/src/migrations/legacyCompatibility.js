// SHA256 of the original UTF-8 files with CRLF normalized to LF. Never regenerate
// these pins from the current files at runtime: changed migrations must fail closed.
const LEGACY_MIGRATIONS = new Map([
  ["001_add_product_type.sql", {
    checksum: "dc5e450e2950bc070211ebc857381d082c57066448d0bec534e1ef799cd524ed",
    columns: [{
      statement: "ALTER TABLE products\n  ADD COLUMN product_type VARCHAR(20) NULL DEFAULT 'PRODUCT' AFTER category",
      table: "products", column: "product_type", type: "varchar(20)", nullable: ["YES"], defaultValue: "PRODUCT",
    }],
  }],
  ["002_quote_item_discount_columns.sql", {
    checksum: "2db598b95d3b657616e43c5abf204803e3f2f69218ae17aad542a3fd38e0e7bb",
    columns: [{
      statement: "ALTER TABLE quote_items\n  ADD COLUMN base_unit_price DECIMAL(10,2) NULL AFTER quantity",
      table: "quote_items", column: "base_unit_price", type: "decimal(10,2)", nullable: ["YES"], defaultValue: null,
    }, {
      statement: "ALTER TABLE quote_items\n  ADD COLUMN discount DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER unit_price",
      table: "quote_items", column: "discount", type: "decimal(5,2)", nullable: ["NO"], defaultValue: "0.00",
    }],
  }],
  ["004_add_is_deleted_admin_to_quotes.sql", {
    checksum: "a5bb249cf85330cca425e097f23e45d5fb1d3fa652dd33ce1e2ccaf194df35fe",
    columns: [{
      statement: "ALTER TABLE quotes\n  ADD COLUMN is_deleted_admin TINYINT DEFAULT 0 AFTER notification_read",
      table: "quotes", column: "is_deleted_admin", type: "tinyint", nullable: ["YES"], defaultValue: "0",
    }],
  }],
  ["006_add_is_deleted_portal_to_quotes.sql", {
    checksum: "94421db77244969aa171d71c3c284b924232b34c16de4dc1904cc52d002247c8",
    columns: [{
      statement: "ALTER TABLE quotes\n  ADD COLUMN is_deleted_portal TINYINT DEFAULT 0 AFTER is_deleted_admin",
      table: "quotes", column: "is_deleted_portal", type: "tinyint", nullable: ["YES"], defaultValue: "0",
    }],
  }],
  ["007_add_product_folio.sql", {
    checksum: "a6d17d6a1945a218e2a31ccd29c97831fe9375d23bae67ba3688537e94717871",
    columns: [{
      statement: "ALTER TABLE products\n  ADD COLUMN folio VARCHAR(30) NULL AFTER id",
      table: "products", column: "folio", type: "varchar(30)", nullable: ["YES"], defaultValue: null,
    }],
  }],
  ["008_add_product_update_metadata.sql", {
    checksum: "451dc2051d4a0625bc937591d7078eafcf9820dec4524fd57d6b73d2dbc8fae5",
    columns: [{
      statement: "ALTER TABLE products\n  ADD COLUMN update_version INT NOT NULL DEFAULT 1 AFTER description",
      table: "products", column: "update_version", type: "int", nullable: ["NO"], defaultValue: "1",
    }, {
      statement: "ALTER TABLE products\n  ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER update_version",
      // The established baseline omits NOT NULL on both product timestamps.
      table: "products", column: "created_at", type: "timestamp", nullable: ["NO", "YES"], defaultValue: "CURRENT_TIMESTAMP",
    }, {
      statement: "ALTER TABLE products\n  ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at",
      table: "products", column: "updated_at", type: "timestamp", nullable: ["NO", "YES"], defaultValue: "CURRENT_TIMESTAMP", onUpdate: true,
    }],
  }],
  ["009_add_product_category_type.sql", {
    checksum: "7a6c16489129dd0f638fa8903eb5b6b483cdd8acd786eddd711e207b9131d4cc",
    columns: [{
      statement: "ALTER TABLE product_categories\n  ADD COLUMN product_type VARCHAR(20) NULL AFTER name",
      table: "product_categories", column: "product_type", type: "varchar(20)", nullable: ["YES"], defaultValue: null,
    }],
  }],
  ["011_add_quote_registration_state.sql", {
    checksum: "257e242aa85beb867ce2eb2e1fbee38a636081e7d2c53b36cdfbcc0e66ad3375",
    columns: [{
      statement: "ALTER TABLE quotes\n  ADD COLUMN is_registered TINYINT NOT NULL DEFAULT 1 AFTER status",
      table: "quotes", column: "is_registered", type: "tinyint", nullable: ["NO"], defaultValue: "1",
    }],
  }],
  ["012_add_quote_registered_at.sql", {
    checksum: "5ba4f7520979de4438ec17c620ef5409b77a79dcb22d411d88be2b6e16b2f632",
    columns: [{
      statement: "ALTER TABLE quotes\n  ADD COLUMN registered_at DATETIME NULL AFTER is_registered",
      table: "quotes", column: "registered_at", type: "datetime", nullable: ["YES"], defaultValue: null,
    }],
  }],
  ["016_add_quote_email_sent_at.sql", {
    checksum: "3ea6cd1e8af375d0cb5909bf0157e180910fdbd21ba3c717bb8713482f46f0a2",
    columns: [{
      statement: "ALTER TABLE quotes\nADD COLUMN email_sent_at DATETIME NULL AFTER registered_at",
      table: "quotes", column: "email_sent_at", type: "datetime", nullable: ["YES"], defaultValue: null,
    }],
  }],
  ["017_add_quote_portal_responded_at.sql", {
    checksum: "2960f708089bbba0e4796ece59bd31e19f126de572259cb9b9714d45652278a0",
    columns: [{
      statement: "ALTER TABLE quotes\nADD COLUMN portal_responded_at DATETIME NULL AFTER is_sent_to_client_portal",
      table: "quotes", column: "portal_responded_at", type: "datetime", nullable: ["YES"], defaultValue: null,
    }],
  }],
  ["020_add_quote_contact_request_origin.sql", {
    checksum: "d5fd713776d37588b604cfe9471528d4fc1177aff42ea971877a694f85b2f3ad",
    columns: [{
      statement: "ALTER TABLE quotes\nADD COLUMN is_contact_requested TINYINT(1) NOT NULL DEFAULT 0 AFTER status",
      table: "quotes", column: "is_contact_requested", type: "tinyint", nullable: ["NO"], defaultValue: "0",
    }],
  }],
  ["021_add_notification_dismissed_to_quotes.sql", {
    checksum: "c09d600c2a0fe42e556253ab0253afcda3e4af905f22b56081a9b783e6195f58",
    columns: [{
      statement: "ALTER TABLE quotes\nADD COLUMN notification_dismissed TINYINT(1) NOT NULL DEFAULT 0 AFTER notification_read",
      table: "quotes", column: "notification_dismissed", type: "tinyint", nullable: ["NO"], defaultValue: "0",
    }],
  }],
  ["022_soft_delete_clients.sql", {
    checksum: "e7014d7932b17ab98dc6150a42703ebc6057123a6ad2a7bc169c507a46d2b458",
    columns: [{
      statement: "ALTER TABLE clients ADD COLUMN is_deleted TINYINT NOT NULL DEFAULT 0",
      table: "clients", column: "is_deleted", type: "tinyint", nullable: ["NO"], defaultValue: "0",
    }],
  }],
  ["023_soft_delete_contacts.sql", {
    checksum: "5b5a59b0972cd59d0471e821720a6382d1849bff5f4908f07a95ba715dcd20cc",
    columns: [{
      statement: "ALTER TABLE client_contacts ADD COLUMN is_deleted TINYINT NOT NULL DEFAULT 0",
      table: "client_contacts", column: "is_deleted", type: "tinyint", nullable: ["NO"], defaultValue: "0",
    }],
  }],
  ["024_add_quote_and_sale_client_contact_snapshots.sql", {
    checksum: "8280c1096b12c7f5926b621e3c2853cd7517a93d3ffea85b18f42080b620b29e",
    columns: [{
      statement: "ALTER TABLE quotes ADD COLUMN client_name VARCHAR(180) NULL",
      table: "quotes", column: "client_name", type: "varchar(180)", nullable: ["YES"], defaultValue: null,
    }, {
      statement: "ALTER TABLE quotes ADD COLUMN contact_name VARCHAR(120) NULL",
      table: "quotes", column: "contact_name", type: "varchar(120)", nullable: ["YES"], defaultValue: null,
    }, {
      statement: "ALTER TABLE sales ADD COLUMN client_name VARCHAR(180) NULL",
      table: "sales", column: "client_name", type: "varchar(180)", nullable: ["YES"], defaultValue: null,
    }, {
      statement: "ALTER TABLE sales ADD COLUMN contact_name VARCHAR(120) NULL",
      table: "sales", column: "contact_name", type: "varchar(120)", nullable: ["YES"], defaultValue: null,
    }],
  }],
]);

function normalizeType(value) {
  if (typeof value !== "string") return null;
  return value.trim().toLowerCase().replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/, "$1");
}

function matchesDefault(actual, expected) {
  if (expected === null) return actual === null;
  if (expected === "CURRENT_TIMESTAMP") {
    return typeof actual === "string" && /^current_timestamp(?:\(0?\))?$/i.test(actual);
  }
  return actual === expected || (typeof actual === "number" && actual === Number(expected));
}

function matchesExtra(actual, column) {
  if (typeof actual !== "string") return false;
  const extra = actual.trim().toLowerCase().replace(/\s+/g, " ")
    .replace(/\bcurrent_timestamp\(0?\)/g, "current_timestamp");
  if (column.type !== "timestamp") return extra === "";
  const expected = column.onUpdate ? "on update current_timestamp" : "";
  return extra === expected || extra === `default_generated ${expected}`.trim();
}

export async function isCompatibleLegacyColumn(connection, migration, statement, error) {
  if (error?.code !== "ER_DUP_FIELDNAME" || typeof statement !== "string") return false;
  const legacy = LEGACY_MIGRATIONS.get(migration?.name);
  if (!legacy || migration.checksum !== legacy.checksum || !Array.isArray(migration.statements)) return false;
  const normalized = statement.replace(/\r\n/g, "\n");
  const column = legacy.columns.find((entry) => entry.statement === normalized);
  if (!column || !migration.statements.some((sql) => typeof sql === "string" && sql.replace(/\r\n/g, "\n") === normalized)) return false;

  const [rows] = await connection.query(
    `SELECT c.COLUMN_TYPE, c.IS_NULLABLE, c.COLUMN_DEFAULT, c.EXTRA,
            c.CHARACTER_SET_NAME, c.COLLATION_NAME, t.TABLE_COLLATION,
            encoding.CHARACTER_SET_NAME AS TABLE_CHARACTER_SET
     FROM information_schema.COLUMNS c
     JOIN information_schema.TABLES t
       ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
     JOIN information_schema.COLLATION_CHARACTER_SET_APPLICABILITY encoding
       ON encoding.COLLATION_NAME = t.TABLE_COLLATION
     WHERE c.TABLE_SCHEMA = DATABASE()
       AND c.TABLE_NAME = ?
       AND c.COLUMN_NAME = ?`,
    [column.table, column.column],
  );
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]) return false;
  const metadata = rows[0];
  // These historical ADD COLUMN statements inherit the table's text encoding.
  if (column.type.startsWith("varchar(")) {
    if (typeof metadata.CHARACTER_SET_NAME !== "string" || !metadata.CHARACTER_SET_NAME
      || typeof metadata.COLLATION_NAME !== "string" || !metadata.COLLATION_NAME
      || metadata.CHARACTER_SET_NAME !== metadata.TABLE_CHARACTER_SET
      || metadata.COLLATION_NAME !== metadata.TABLE_COLLATION) return false;
  }
  return normalizeType(metadata.COLUMN_TYPE) === column.type
    && column.nullable.includes(metadata.IS_NULLABLE)
    && matchesDefault(metadata.COLUMN_DEFAULT, column.defaultValue)
    && matchesExtra(metadata.EXTRA, column);
}
