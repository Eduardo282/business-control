CREATE TABLE email_outbox_intents (
  dedup_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  job_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_email_outbox_intent_job (job_id),
  CONSTRAINT fk_email_outbox_intent_job FOREIGN KEY (job_id) REFERENCES email_outbox(id) ON DELETE CASCADE
) ENGINE=InnoDB;
