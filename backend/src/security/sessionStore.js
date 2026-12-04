import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { pool } from "../config/db.js";

const revocations = new EventEmitter();
revocations.setMaxListeners(0);
export const digest = (value) => createHash("sha256").update(value).digest("hex");

export function credentialBinding(kind, row) {
  return digest(JSON.stringify(kind === "admin"
    ? [kind, String(row.id), row.password_hash, row.email, String(row.role_id), row.role_name, Number(row.is_active)]
    : [kind, String(row.id), row.portal_password_hash, row.email, String(row.client_id),
      Number(row.is_active), Number(row.has_portal_access), Number(row.is_deleted), Number(row.client_deleted)]));
}

export async function readSessionIdentity(kind, id, runner = pool, lock = false) {
  const sql = kind === "admin"
    ? `SELECT u.id, u.full_name, u.email, u.telefono, u.password_hash, u.is_active,
        r.id AS role_id, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id
        WHERE u.id = ? AND u.is_active = 1`
    : `SELECT cc.id, cc.client_id, cc.full_name, cc.email, cc.phone, cc.position_title,
        cc.portal_password_hash, cc.has_portal_access, cc.is_active, cc.is_deleted,
        c.is_deleted AS client_deleted FROM client_contacts cc JOIN clients c ON c.id = cc.client_id
        WHERE cc.id = ? AND cc.is_active = 1 AND cc.has_portal_access = 1
          AND cc.is_deleted = 0 AND c.is_deleted = 0`;
  const [rows] = await runner.query(`${sql}${lock ? " FOR UPDATE" : ""}`, [id]);
  return rows[0] || null;
}

export function publicSessionUser(kind, row) {
  if (kind === "admin") return { id: row.id, full_name: row.full_name, email: row.email,
    telefono: row.telefono, role: { id: row.role_id, name: row.role_name } };
  return { id: row.id, client_id: row.client_id, full_name: row.full_name, email: row.email,
    phone: row.phone, position_title: row.position_title, has_portal_access: true, is_active: true };
}

export function createMysqlSessionStore(database = pool) {
  return {
    async create(session, expectedCredential) {
      const connection = await database.getConnection();
      let discard = false;
      try {
        await connection.beginTransaction();
        const row = await readSessionIdentity(session.kind, session.subjectId, connection, true);
        const credential = session.kind === "admin" ? row?.password_hash : row?.portal_password_hash;
        if (!row || credential !== expectedCredential) throw new Error("Credentials changed. Sign in again.");
        session.binding = credentialBinding(session.kind, row);
        await connection.query(`INSERT INTO auth_sessions
          (id, token_hash, kind, subject_id, client_id, role_id, credential_binding, csrf_token, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, TIMESTAMPADD(MICROSECOND, ? * 1000, '1970-01-01 00:00:00'))`,
        [session.id, session.tokenHash, session.kind, session.subjectId, row.client_id || null,
          row.role_id || null, session.binding, session.csrfToken, session.expiresAt]);
        await connection.commit();
        return row;
      } catch (error) {
        try { await connection.rollback(); } catch { discard = true; }
        throw error;
      } finally {
        if (discard && connection.destroy) connection.destroy();
        else connection.release();
      }
    },
    async find(tokenHash, kind) {
      const [rows] = await database.query(`SELECT auth_sessions.*,
        TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', expires_at) DIV 1000 AS expires_at_ms FROM auth_sessions
        WHERE token_hash = ? AND kind = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)`, [tokenHash, kind]);
      return rows[0] || null;
    },
    identity: (kind, id) => readSessionIdentity(kind, id, database),
    async invalidIds(ids) {
      const invalid = new Set(ids);
      for (let start = 0; start < ids.length; start += 200) {
        const batch = ids.slice(start, start + 200);
        const placeholders = batch.map(() => "?").join(",");
        const [admins] = await database.query(`SELECT s.id AS session_id, s.credential_binding,
          u.id, u.email, u.password_hash, u.is_active, r.id AS role_id, r.name AS role_name
          FROM auth_sessions s JOIN users u ON u.id = s.subject_id JOIN roles r ON r.id = u.role_id
          WHERE s.id IN (${placeholders}) AND s.kind = 'admin' AND s.revoked_at IS NULL
            AND s.expires_at > UTC_TIMESTAMP(3) AND u.is_active = 1`, batch);
        const [contacts] = await database.query(`SELECT s.id AS session_id, s.credential_binding,
          cc.id, cc.email, cc.portal_password_hash, cc.client_id, cc.is_active, cc.has_portal_access,
          cc.is_deleted, c.is_deleted AS client_deleted
          FROM auth_sessions s JOIN client_contacts cc ON cc.id = s.subject_id
          JOIN clients c ON c.id = cc.client_id
          WHERE s.id IN (${placeholders}) AND s.kind = 'portal' AND s.revoked_at IS NULL
            AND s.expires_at > UTC_TIMESTAMP(3) AND cc.is_active = 1 AND cc.has_portal_access = 1
            AND cc.is_deleted = 0 AND c.is_deleted = 0`, batch);
        for (const [kind, rows] of [["admin", admins], ["portal", contacts]]) {
          for (const row of rows) {
            if (row.credential_binding === credentialBinding(kind, row)) invalid.delete(row.session_id);
          }
        }
      }
      return invalid;
    },
    async revoke(id) {
      await database.query("UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND revoked_at IS NULL", [id]);
      publishSessionRevocation({ sessionId: id });
    },
    subscribe: subscribeSessionRevocations,
  };
}

// External transaction owners publish only AFTER their successful commit.
export async function revokeSessions(scope, runner = pool) {
  const predicates = [];
  const values = [];
  for (const [key, column] of Object.entries({ sessionId: "id", kind: "kind", subjectId: "subject_id", clientId: "client_id", roleId: "role_id" })) {
    if (scope[key] !== undefined) { predicates.push(`${column} = ?`); values.push(scope[key]); }
  }
  if (!predicates.length) throw new Error("Session revocation requires a scope");
  await runner.query(`UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP(3)
    WHERE revoked_at IS NULL AND ${predicates.join(" AND ")}`, values);
}
export const publishSessionRevocation = (scope) => revocations.emit("revoke", scope);
export function subscribeSessionRevocations(listener) {
  revocations.on("revoke", listener);
  return () => revocations.off("revoke", listener);
}

export async function runSessionChange(scope, change, runner = pool) {
  const ownTransaction = runner === pool;
  const connection = ownTransaction ? await pool.getConnection() : runner;
  let discard = false;
  try {
    if (ownTransaction) await connection.beginTransaction();
    const result = await change(connection);
    if (result !== false) await revokeSessions(scope, connection);
    if (ownTransaction) {
      await connection.commit();
      if (result !== false) publishSessionRevocation(scope);
    }
    return result;
  } catch (error) {
    if (ownTransaction) {
      try { await connection.rollback(); } catch { discard = true; }
    }
    throw error;
  } finally {
    if (ownTransaction) {
      if (discard && connection.destroy) connection.destroy();
      else connection.release();
    }
  }
}
