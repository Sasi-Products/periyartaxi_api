CREATE TABLE IF NOT EXISTS ride_messages (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ride_id INT UNSIGNED NOT NULL,
  sender_id INT UNSIGNED NOT NULL,
  recipient_id INT UNSIGNED NOT NULL,
  client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  body VARCHAR(1000) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at DATETIME NULL,
  UNIQUE KEY ride_message_retry (ride_id, sender_id, client_id),
  KEY ride_message_read (ride_id, recipient_id, read_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
