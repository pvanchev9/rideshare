-- Apply after 001-single-user-accounts.sql. Additive and safe to rerun.
-- Reservation/profile IDs retain their existing types; references are checked by
-- joins on every request rather than assuming the legacy schema's FK types.
CREATE TABLE IF NOT EXISTS ride_chat_messages (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reservation_id BIGINT NOT NULL,
  sender_id BIGINT NOT NULL,
  client_id VARCHAR(64) NOT NULL,
  body VARCHAR(2000) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY chat_retry (reservation_id, sender_id, client_id),
  KEY chat_history (reservation_id, id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ride_chat_reads (
  reservation_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  last_message_id INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (reservation_id, user_id)
);
