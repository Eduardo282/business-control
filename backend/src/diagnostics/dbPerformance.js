import mysql from "mysql2/promise";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { openSync, readSync, closeSync } from "node:fs";
import { createConnection } from "node:net";
import { createBoundedPool } from "../config/boundedPool.js";

const TIMEOUT_MS = 5000;
const CLEANUP_TIMEOUT_MS = 1000;
const SALE_COLUMNS = "id, folio, quote_id, client_id, contact_id, client_name, contact_name, user_id, created_at, total, notes, status, email_sent_at, is_sent_to_client_portal, portal_sent_at, is_deleted_admin, is_deleted_portal";
const EXPLAIN_TEMPLATES = Object.freeze({
  "client-by-id": "SELECT id FROM clients WHERE id = ?",
  "product-by-id": "SELECT id FROM products WHERE id = ?",
  "quote-by-id": "SELECT id FROM quotes WHERE id = ?",
  "sales-list": `SELECT ${SALE_COLUMNS} FROM sales WHERE is_deleted_admin = 0 ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
  "sales-list-user": `SELECT ${SALE_COLUMNS} FROM sales WHERE user_id = ? AND is_deleted_admin = 0 ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
  "sales-list-portal": `SELECT ${SALE_COLUMNS} FROM sales WHERE contact_id = ? AND is_sent_to_client_portal = 1 AND is_deleted_portal = 0 ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
});
const DIGEST_SQL = `SELECT DIGEST AS digest, COUNT_STAR AS executions,
  SUM_TIMER_WAIT / 1000000000 AS total_ms, AVG_TIMER_WAIT / 1000000000 AS avg_ms,
  MAX_TIMER_WAIT / 1000000000 AS max_ms, SUM_ROWS_EXAMINED AS rows_examined,
  SUM_ROWS_SENT AS rows_sent, SUM_ERRORS AS errors
  FROM performance_schema.events_statements_summary_by_digest
  WHERE SCHEMA_NAME = ? AND DIGEST IS NOT NULL
  ORDER BY SUM_TIMER_WAIT DESC LIMIT ?`;

function invalid() {
  return new Error("Diagnostics require explicit opt-in, connection settings, and valid bounded arguments.");
}

export function readDiagnosticEnvironment(source) {
  if (source.DB_DIAGNOSTICS_ENABLED !== "true") throw invalid();
  for (const key of ["HOST", "PORT", "USER", "PASSWORD", "DATABASE"]) {
    const value = source[`DB_DIAGNOSTICS_${key}`];
    if (typeof value !== "string" || (key !== "PASSWORD" && !value.trim())) throw invalid();
  }
  const port = Number(source.DB_DIAGNOSTICS_PORT);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw invalid();
  return {
    host: source.DB_DIAGNOSTICS_HOST, port, user: source.DB_DIAGNOSTICS_USER,
    password: source.DB_DIAGNOSTICS_PASSWORD, database: source.DB_DIAGNOSTICS_DATABASE,
    connectionLimit: 1, waitForConnections: false, queueLimit: 1,
    connectTimeout: TIMEOUT_MS, multipleStatements: false,
    supportBigNumbers: true, bigNumberStrings: true,
  };
}

export function readDiagnosticArguments(args) {
  const { values } = parseArgs({ args, options: {
    digests: { type: "boolean" }, explain: { type: "string" },
    id: { type: "string" }, limit: { type: "string", default: "20" }, help: { type: "boolean" },
    offset: { type: "string" }, "digest-map": { type: "string" },
  } });
  if (values.help) return { help: true };
  const limit = Number(values.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw invalid();
  if (values.explain) {
    const needsId = values.explain !== "sales-list";
    const list = values.explain.startsWith("sales-list");
    const offset = Number(values.offset ?? 0);
    if (values.digests || values["digest-map"] || !Object.hasOwn(EXPLAIN_TEMPLATES, values.explain)
      || (needsId ? !/^[1-9]\d{0,14}$/.test(values.id || "") : values.id !== undefined)
      || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000
      || (!list && values.offset !== undefined)) throw invalid();
    return { explain: values.explain, id: values.id, limit, ...(list ? { offset } : {}) };
  }
  if (!values.digests || values.id !== undefined || values.offset !== undefined) throw invalid();
  return { digests: true, limit, ...(values["digest-map"] ? { digestMap: values["digest-map"] } : {}) };
}

export function validateDigestMap(map) {
  if (!map || typeof map !== "object" || Array.isArray(map) || Object.keys(map).length > 100) throw invalid();
  for (const [digest, label] of Object.entries(map)) {
    if (!/^[a-f0-9]{32}(?:[a-f0-9]{32})?$/.test(digest)
      || typeof label !== "string" || !Object.hasOwn(EXPLAIN_TEMPLATES, label)) throw invalid();
  }
  return map;
}

function readDigestMap(path) {
  // Offline JSON associates operator-verified server hashes with registered
  // labels. Never guess mysql's digest algorithm or retrieve DIGEST_TEXT.
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(65537);
    const length = readSync(fd, buffer, 0, buffer.length, 0);
    if (length > 65536) throw invalid();
    return validateDigestMap(JSON.parse(buffer.subarray(0, length).toString("utf8")));
  } finally { closeSync(fd); }
}

function numeric(value) {
  const text = String(value);
  return /^\d{1,30}(\.\d{1,12})?$/.test(text) ? text : null;
}

function digestSummary(row, labels) {
  const digest = /^[a-f0-9]{32,64}$/i.test(row.digest) ? row.digest : null;
  return {
    digest,
    template: Object.hasOwn(labels, digest?.toLowerCase()) ? labels[digest.toLowerCase()] : "unregistered",
    ...Object.fromEntries(["executions", "total_ms", "avg_ms", "max_ms", "rows_examined", "rows_sent", "errors"]
      .map((key) => [key, numeric(row[key])])),
  };
}

export function summarizePlan(raw) {
  if (typeof raw !== "string" || raw.length > 262144) throw new Error("Diagnostic plan exceeded its output bound.");
  const plan = JSON.parse(raw);
  const tables = [];
  let filesort = false, temporaryTable = false;
  const accessTypes = new Set(["system", "const", "eq_ref", "ref", "fulltext", "ref_or_null", "index_merge", "unique_subquery", "index_subquery", "range", "index", "ALL"]);
  let nodes = 0;
  function visit(node, depth = 0) {
    if (!node || typeof node !== "object") return;
    if (++nodes > 1000 || depth > 30) throw new Error("Diagnostic plan exceeded its structure bound.");
    filesort ||= node.using_filesort === true;
    temporaryTable ||= node.using_temporary_table === true;
    if (node.table && typeof node.table === "object") {
      const table = node.table;
      if (tables.length >= 100) throw new Error("Diagnostic plan exceeded its table bound.");
      tables.push({
        accessType: accessTypes.has(table.access_type) ? table.access_type : "unknown",
        indexUsed: Boolean(table.key), coveringIndex: table.using_index === true,
        estimatedRowsExaminedPerScan: numeric(table.rows_examined_per_scan),
        estimatedRowsProducedPerJoin: numeric(table.rows_produced_per_join),
        filteredPercent: numeric(table.filtered),
      });
    }
    for (const child of Object.values(node)) visit(child, depth + 1);
  }
  visit(plan);
  return { source: "optimizer_estimates_not_measured_rows", filesort, temporaryTable, tables };
}

export async function runDiagnostics({ source, args, createPool = (options) => mysql.createPool(options), loadDigestMap = readDigestMap,
  createTransport = (options) => createConnection({ host: options.host, port: options.port }) }) {
  const request = readDiagnosticArguments(args);
  if (request.help) return { usage: "db:diagnose --digests [--limit 1..100] [--digest-map <offline JSON hash-to-registered-label map>] | --explain sales-list|sales-list-user|sales-list-portal [--id <user/contact ID>] [--limit 1..100] [--offset 0..1000000] | --explain client-by-id|product-by-id|quote-by-id --id <positive integer>. Set DB_DIAGNOSTICS_ENABLED=true and DB_DIAGNOSTICS_HOST/PORT/USER/PASSWORD/DATABASE explicitly; use a read-only account with Performance Schema SELECT access. No .env is loaded." };
  const options = readDiagnosticEnvironment(source);
  const labels = request.digestMap ? validateDigestMap(loadDigestMap(request.digestMap)) : {};
  const transports = new Set();
  const pool = createBoundedPool(createPool({ ...options, stream: () => {
    const transport = createTransport(options);
    transports.add(transport);
    transport.once("close", () => transports.delete(transport));
    return transport;
  } }), {
    MYSQL_CONNECTION_LIMIT: 1, MYSQL_QUEUE_LIMIT: 1,
    MYSQL_ACQUIRE_TIMEOUT_MS: TIMEOUT_MS, MYSQL_CONNECT_TIMEOUT_MS: TIMEOUT_MS,
  });
  let connection;
  async function query(sql, params) {
    let timer;
    try {
      return await Promise.race([
        connection.query({ sql, timeout: TIMEOUT_MS }, params),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => {
            connection.destroy();
            reject(new Error("Diagnostic read deadline exceeded."));
          }, TIMEOUT_MS);
        }),
      ]);
    } finally { clearTimeout(timer); }
  }
  try {
    connection = await pool.getConnection();
    await query("START TRANSACTION READ ONLY");
    if (request.digests) {
      const [rows] = await query(DIGEST_SQL, [options.database, request.limit]);
      return {
        source: "performance_schema.events_statements_summary_by_digest",
        scope: "server_cumulative_since_digest_reset", order: "total_ms_desc",
        rowsExaminedSource: "server_measured_SUM_ROWS_EXAMINED",
        templateLabelsSource: request.digestMap ? "operator_verified_offline_digest_map" : "unregistered_no_mapping_provided",
        digests: rows.slice(0, request.limit).map((row) => digestSummary(row, labels)),
      };
    }
    const list = request.explain.startsWith("sales-list");
    const params = list ? [request.limit, request.offset] : [];
    if (request.id !== undefined) params.unshift(request.id);
    const [rows] = await query(`EXPLAIN FORMAT=JSON ${EXPLAIN_TEMPLATES[request.explain]}`, params);
    return { template: request.explain, ...summarizePlan(rows[0]?.EXPLAIN) };
  } finally {
    // Closing the dedicated read-only session rolls back without extra SQL.
    connection?.destroy();
    // Own even partially handshaken sockets: mysql2 clears connectTimeout on
    // first data, and driver.end() may wait forever for handshake completion.
    for (const transport of transports) transport.destroy();
    let timer;
    try {
      await Promise.race([
        pool.end(),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Diagnostic cleanup deadline exceeded.")), CLEANUP_TIMEOUT_MS);
        }),
      ]);
    } finally { clearTimeout(timer); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDiagnostics({ source: process.env, args: process.argv.slice(2) }).then((result) => {
    console.log(JSON.stringify(result));
  }, () => {
    // Driver errors may contain credentials, SQL or connection identifiers.
    console.error("Database diagnostics failed. Check explicit opt-in, arguments, read-only credentials and Performance Schema access. No server configuration was changed.");
    process.exitCode = 1;
  });
}
