CREATE TABLE IF NOT EXISTS customer_account_preferences (
 user_id INT UNSIGNED PRIMARY KEY,
 email VARCHAR(254) NULL,
 photo MEDIUMBLOB NULL,
 ride_push BOOLEAN NOT NULL DEFAULT TRUE,
 offers_push BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS customer_mobile_changes (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 user_id INT UNSIGNED NOT NULL,
 session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 old_mobile VARCHAR(20) NOT NULL,
 new_mobile VARCHAR(20) NOT NULL,
 old_code CHAR(64) CHARACTER SET ascii NOT NULL,
 new_code CHAR(64) CHARACTER SET ascii NOT NULL,
 attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
 used_at DATETIME NULL,
 expires_at DATETIME NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 KEY customer_mobile_requests (user_id,created_at),
 KEY recipient_mobile_requests (new_mobile,created_at)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS ride_share_links (
 token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 ride_id INT UNSIGNED NOT NULL,
 user_id INT UNSIGNED NOT NULL,
 expires_at DATETIME NOT NULL,
 revoked_at DATETIME NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 KEY share_owner_ride (user_id,ride_id,expires_at)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS customer_support_requests (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 user_id INT UNSIGNED NOT NULL,
 ride_id INT UNSIGNED NULL,
 branch_id INT UNSIGNED NULL,
 category VARCHAR(24) NOT NULL,
 message TEXT NOT NULL,
 status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
 reply TEXT NULL,
 handled_by INT UNSIGNED NULL,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY support_request_key (user_id,request_key),
 KEY support_branch (branch_id,id),
 request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS customer_push_sessions (
 token VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci PRIMARY KEY,
 session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 KEY push_session (session_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS customer_notification_events (
 user_id INT UNSIGNED NOT NULL,
 event_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 PRIMARY KEY (user_id,event_key)
) ENGINE=InnoDB;
