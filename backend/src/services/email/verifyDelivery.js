import "dotenv/config";
import { pool } from "../../config/db.js";
import { emailOutboxRepository } from "../../repositories/emailOutbox.repository.js";

const usage = "email:verify -- <job-id> <accepted|not-sent|reconcile> [SMTP-accepted-at-ISO]";
try {
  const args = process.argv.slice(process.argv[2] === "--" ? 3 : 2);
  const [id, outcome, timestamp] = args;
  if (!/^[0-9a-f-]{36}$/i.test(id || "") || !["accepted", "not-sent", "reconcile"].includes(outcome)
    || args.length !== (outcome === "accepted" ? 3 : 2)
    || (outcome === "accepted" && !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp))) {
    throw new Error(usage);
  }
  if (outcome === "reconcile") {
    const job = await emailOutboxRepository.get(id);
    if (job?.state !== "accepted" || !job.accepted_at) throw new Error("Only an accepted receipt can be reconciled");
  } else {
    await emailOutboxRepository.verifyDelivery(id, outcome, timestamp ? new Date(timestamp) : null);
  }
  if (outcome !== "not-sent") await emailOutboxRepository.reconcile(id);
  const job = await emailOutboxRepository.get(id);
  console.info(JSON.stringify({ job_id: job.id, delivery_status: job.state,
    accepted_at: job.accepted_at, reconciled_at: job.reconciled_at }));
} catch (error) {
  console.error(error.code ? `Email verification failed (${error.code}).` : error.message);
  process.exitCode = 1;
} finally { await pool.end(); }
