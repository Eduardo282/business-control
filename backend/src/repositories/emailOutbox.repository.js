import { randomUUID } from "node:crypto";
import { pool } from "../config/db.js";

export function createOutboxRepository(database = pool) {
  return {
    async insert(job, runner = database, attempt = 0) {
      const ownsConnection = runner === database && typeof database.getConnection === "function";
      const connection = ownsConnection ? await database.getConnection() : runner;
      try {
      if (ownsConnection) await connection.beginTransaction();
      // Upgrade from the interrupted first outbox version requires verification
      // of unresolved jobs before any new content may be submitted.
      const [legacy] = await connection.query(`SELECT id FROM email_outbox WHERE content_key IS NULL
        AND (state IN ('queued','preparing','sending','uncertain') OR (state = 'accepted' AND reconciled_at IS NULL)) LIMIT 1`);
      if (legacy.length) throw new Error("Legacy email jobs require verification before enqueue");
      const [known] = await connection.query(`SELECT j.*, i.content_key AS intent_content_key
        FROM email_outbox_intents i JOIN email_outbox j ON j.id = i.job_id WHERE i.dedup_key = ?`, [job.dedup_key]);
      if (known.length) {
        if (known[0].intent_content_key !== job.content_key) throw new Error("Email intent content changed");
        if (ownsConnection) await connection.commit();
        return known[0];
      }
      await connection.query(`INSERT INTO email_outbox
        (id, dedup_key, message_id, payload, kind, entity_id, content_key) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE id = id`,
      [job.id, job.dedup_key, job.message_id, job.payload, job.kind, job.entity_id, job.content_key]);
      // Exact unique-index lookups avoid locking unrelated jobs during coalescing.
      let [rows] = await connection.query("SELECT * FROM email_outbox WHERE dedup_key = ? FOR UPDATE", [job.dedup_key]);
      if (!rows.length) [rows] = await connection.query("SELECT * FROM email_outbox WHERE active_key = ? FOR UPDATE", [job.content_key]);
      if (!rows[0] || rows[0].content_key !== job.content_key) {
        throw new Error("Email request intent was reused with different content");
      }
      await connection.query(`INSERT INTO email_outbox_intents (dedup_key, job_id, content_key) VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE dedup_key = dedup_key`, [job.dedup_key, rows[0].id, job.content_key]);
      const [mapped] = await connection.query(`SELECT j.*, i.content_key AS intent_content_key
        FROM email_outbox_intents i JOIN email_outbox j ON j.id = i.job_id WHERE i.dedup_key = ? FOR UPDATE`, [job.dedup_key]);
      if (mapped[0]?.intent_content_key !== job.content_key) throw new Error("Email intent content changed");
      if (mapped[0].id !== rows[0].id && rows[0].id === job.id) {
        await connection.query("DELETE FROM email_outbox WHERE id = ? AND state = 'queued'", [job.id]);
      }
      if (ownsConnection) await connection.commit();
      return mapped[0];
      } catch (error) {
        if (ownsConnection) await connection.rollback();
        if (ownsConnection && error.code === "ER_LOCK_DEADLOCK" && attempt < 2) {
          return this.insert(job, runner, attempt + 1);
        }
        throw error;
      } finally { if (ownsConnection) connection.release(); }
    },
    async assertReady() {
      await database.query("SELECT content_key, active_key, reconciliation_available_at FROM email_outbox LIMIT 0");
      await database.query("SELECT dedup_key, job_id, content_key FROM email_outbox_intents LIMIT 0");
      const [indexes] = await database.query("SHOW INDEX FROM email_outbox WHERE Key_name = 'uq_email_outbox_active'");
      if (!indexes.some((index) => Number(index.Non_unique) === 0)) throw new Error("Email active-content fence is missing");
      const [legacy] = await database.query(`SELECT id FROM email_outbox WHERE content_key IS NULL
        AND (state IN ('queued','preparing','sending','uncertain') OR (state = 'accepted' AND reconciled_at IS NULL)) LIMIT 1`);
      if (legacy.length) throw new Error("Legacy email jobs require verification before starting the worker");
    },
    async get(id) {
      const [rows] = await database.query("SELECT * FROM email_outbox WHERE id = ?", [id]);
      return rows[0] || null;
    },
    async latestForEntity(kind, entityId) {
      const [rows] = await database.query(`SELECT * FROM email_outbox WHERE kind = ? AND entity_id = ?
        ORDER BY created_at DESC, id DESC LIMIT 1`, [kind, entityId]);
      return rows[0] || null;
    },
    async verifyDelivery(id, outcome, acceptedAt = null) {
      if (!["accepted", "not-sent"].includes(outcome)) throw new Error("Invalid verification outcome");
      if (outcome === "accepted" && (!(acceptedAt instanceof Date) || !Number.isFinite(acceptedAt.getTime())
        || acceptedAt.getTime() > Date.now())) throw new Error("A verified SMTP acceptance timestamp is required");
      const connection = await database.getConnection();
      try {
        await connection.beginTransaction();
        const [[job]] = await connection.query("SELECT * FROM email_outbox WHERE id = ? FOR UPDATE", [id]);
        if (!job) throw new Error("Email job not found");
        const expiredLegacyPreparation = job.content_key === null && ["queued", "preparing"].includes(job.state)
          && (!job.lease_until || new Date(job.lease_until).getTime() < Date.now());
        const expiredLegacySend = job.content_key === null && job.state === "sending" && job.lease_until
          && new Date(job.lease_until).getTime() < Date.now();
        if (job.state !== "uncertain" && !expiredLegacySend && !(outcome === "not-sent" && expiredLegacyPreparation)) {
          throw new Error("Only uncertain or inactive legacy preparation jobs can be verified");
        }
        await connection.query(`UPDATE email_outbox SET state = ?, accepted_at = ?, error_code = ?,
          claim_token = NULL, lease_until = NULL, reconciliation_attempts = 0,
          reconciliation_available_at = NOW(3) WHERE id = ?`,
        [outcome === "accepted" ? "accepted" : "failed", outcome === "accepted" ? acceptedAt : null,
          outcome === "accepted" ? null : "EMAIL_VERIFIED_NOT_SENT", id]);
        await connection.commit();
      } catch (error) { await connection.rollback(); throw error; }
      finally { connection.release(); }
      return this.get(id);
    },
    async recover() {
      // A sending lease is NEVER returned to the queue, even without a receipt.
      await database.query(`UPDATE email_outbox SET state = 'uncertain', error_code = 'EMAIL_INTERRUPTED',
        lease_until = NULL WHERE state = 'sending' AND lease_until < NOW(3)`);
      await database.query(`UPDATE email_outbox SET state = IF(attempts < 3, 'queued', 'failed'),
        available_at = DATE_ADD(NOW(3), INTERVAL 60 SECOND), error_code = 'EMAIL_PREPARATION_INTERRUPTED',
        claim_token = NULL, lease_until = NULL WHERE state = 'preparing' AND lease_until < NOW(3)`);
    },
    async claim() {
      const token = randomUUID();
      const [result] = await database.query(`UPDATE email_outbox SET state = 'preparing', attempts = attempts + 1,
        claim_token = ?, lease_until = DATE_ADD(NOW(3), INTERVAL 5 MINUTE)
        WHERE state = 'queued' AND available_at <= NOW(3) AND attempts < 3 ORDER BY available_at, id LIMIT 1`, [token]);
      if (!result.affectedRows) return null;
      const [rows] = await database.query("SELECT * FROM email_outbox WHERE claim_token = ? AND state = 'preparing'", [token]);
      return rows[0] || null;
    },
    async sending(job) {
      const [result] = await database.query(`UPDATE email_outbox SET state = 'sending',
        lease_until = DATE_ADD(NOW(3), INTERVAL 5 MINUTE)
        WHERE id = ? AND claim_token = ? AND state = 'preparing' AND lease_until > NOW(3)`, [job.id, job.claim_token]);
      return result.affectedRows === 1;
    },
    async finish(job, state, code = null, acceptedAt = new Date()) {
      const [result] = await database.query(`UPDATE email_outbox SET state = ?, error_code = ?,
        accepted_at = IF(? = 'accepted', ?, accepted_at), lease_until = NULL, claim_token = NULL,
        available_at = DATE_ADD(NOW(3), INTERVAL ? SECOND)
        WHERE id = ? AND claim_token = ? AND (state = 'sending'
          OR (state = 'uncertain' AND error_code = 'EMAIL_INTERRUPTED'))`,
      [state, code, state, acceptedAt, 30 * 2 ** job.attempts, job.id, job.claim_token]);
      if (result.affectedRows !== 1) {
        // Retrying a receipt after a lost acknowledgement must not send again.
        const existing = await this.get(job.id);
        if (existing?.state !== state || (state === "accepted" && !existing.accepted_at)) {
          throw new Error("Outbox receipt was not persisted");
        }
      }
    },
    async preparationFailed(job, code, retry) {
      await database.query(`UPDATE email_outbox SET state = ?, error_code = ?,
        available_at = DATE_ADD(NOW(3), INTERVAL ? SECOND), lease_until = NULL, claim_token = NULL
        WHERE id = ? AND claim_token = ? AND state = 'preparing'`,
      [retry && job.attempts < 3 ? "queued" : "failed", code, 30 * 2 ** job.attempts, job.id, job.claim_token]);
    },
    async pendingReconciliation() {
      const [rows] = await database.query(`SELECT id FROM email_outbox WHERE state = 'accepted'
        AND reconciled_at IS NULL AND reconciliation_available_at <= NOW(3)
        ORDER BY reconciliation_available_at, accepted_at, id LIMIT 20`);
      return rows;
    },
    async reconcile(id) {
      const connection = await database.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.query("SELECT * FROM email_outbox WHERE id = ? FOR UPDATE", [id]);
        const job = rows[0];
        if (job?.state === "accepted" && !job.reconciled_at) {
          if (["quote", "sale"].includes(job.kind)) {
            const table = job.kind === "quote" ? "quotes" : "sales";
            const [result] = await connection.query(`UPDATE ${table}
              SET email_sent_at = GREATEST(COALESCE(email_sent_at, ?), ?),
              status = CASE WHEN status IN ('ACEPTADA','RECHAZADA','CANCELADA') THEN status ELSE 'ENVIADA' END
              WHERE id = ?`, [job.accepted_at, job.accepted_at, job.entity_id]);
            if (!result.affectedRows) throw Object.assign(new Error("Outbox business record missing"), { code: "EMAIL_ORPHANED" });
          }
          await connection.query("UPDATE email_outbox SET reconciled_at = NOW(3), error_code = NULL WHERE id = ?", [id]);
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        // Backoff removes broken records from the head of the batch. After ten
        // failures an operator must repair/requeue reconciliation, never SMTP.
        await connection.query(`UPDATE email_outbox SET
          reconciliation_available_at = IF(reconciliation_attempts >= 9, NULL,
            DATE_ADD(NOW(3), INTERVAL LEAST(3600, 60 * POW(2, reconciliation_attempts)) SECOND)),
          reconciliation_attempts = reconciliation_attempts + 1, error_code = ?
          WHERE id = ? AND state = 'accepted' AND reconciled_at IS NULL`,
        [error.code === "EMAIL_ORPHANED" ? "EMAIL_ORPHANED" : "EMAIL_RECONCILIATION_PENDING", id]);
        throw error;
      } finally { connection.release(); }
    },
  };
}

export const emailOutboxRepository = createOutboxRepository();
