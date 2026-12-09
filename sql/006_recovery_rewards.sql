CREATE TABLE IF NOT EXISTS reward_program (
 id TINYINT UNSIGNED PRIMARY KEY,
 config JSON NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS reward_entries (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 customer_id INT UNSIGNED NOT NULL,
 branch_id INT UNSIGNED NULL,
 ride_id INT UNSIGNED NULL,
 kind VARCHAR(24) NOT NULL,
 points BIGINT NOT NULL,
 debt_delta BIGINT NOT NULL DEFAULT 0,
 expires_at DATETIME NULL,
 actor_id INT UNSIGNED NULL,
 reason VARCHAR(500) NULL,
 reference VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 KEY rewards_customer (customer_id,id),
 KEY rewards_ride (ride_id,kind,id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS reward_allocations (
 debit_id INT UNSIGNED NOT NULL,
 credit_id INT UNSIGNED NOT NULL,
 points BIGINT UNSIGNED NOT NULL,
 PRIMARY KEY(debit_id,credit_id),
 KEY reward_credit (credit_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS offers (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 branch_id INT UNSIGNED NULL,
 config JSON NOT NULL,
 active BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS offer_uses (
 offer_id INT UNSIGNED NOT NULL,
 ride_id INT UNSIGNED NOT NULL,
 customer_id INT UNSIGNED NOT NULL,
 branch_id INT UNSIGNED NOT NULL,
 discount_paise BIGINT UNSIGNED NOT NULL,
 first_ride BOOLEAN NOT NULL DEFAULT FALSE,
 status VARCHAR(12) NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY (offer_id,ride_id),
 KEY offer_customer (offer_id,customer_id,status),
 KEY offer_report (branch_id,created_at),
 KEY offer_ride (ride_id)
) ENGINE=InnoDB;

SET @rewards_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payments' AND COLUMN_NAME='refunded_paise')=0,
 'ALTER TABLE payments ADD refunded_paise BIGINT UNSIGNED NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE rewards_stmt FROM @rewards_ddl;
EXECUTE rewards_stmt;
DEALLOCATE PREPARE rewards_stmt;
