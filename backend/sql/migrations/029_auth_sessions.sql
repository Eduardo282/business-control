CREATE TABLE IF NOT EXISTS auth_sessions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  kind ENUM('admin', 'portal') NOT NULL,
  subject_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  role_id BIGINT UNSIGNED NULL,
  credential_binding CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  csrf_token CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  INDEX auth_sessions_subject (kind, subject_id, revoked_at),
  INDEX auth_sessions_client (client_id, revoked_at),
  INDEX auth_sessions_role (role_id, revoked_at),
  INDEX auth_sessions_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS auth_attempt_windows (
  budget_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  attempts INT UNSIGNED NOT NULL,
  reset_at DATETIME(3) NOT NULL,
  INDEX auth_attempt_windows_expiry (reset_at)
) ENGINE=InnoDB;
