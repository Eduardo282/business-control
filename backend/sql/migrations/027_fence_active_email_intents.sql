ALTER TABLE email_outbox
  ADD COLUMN content_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN active_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (CASE
      WHEN state IN ('queued', 'preparing', 'sending', 'uncertain')
        OR (state = 'accepted' AND reconciled_at IS NULL)
      THEN content_key ELSE NULL END) STORED,
  ADD UNIQUE KEY uq_email_outbox_active (active_key);
