CREATE TABLE IF NOT EXISTS wallet_accounts (
  customer_id INT UNSIGNED PRIMARY KEY,
  balance_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  reserved_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  frozen BOOLEAN NOT NULL DEFAULT FALSE,
  CHECK (balance_paise >= reserved_paise)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_id INT UNSIGNED NOT NULL,
  kind VARCHAR(24) NOT NULL,
  delta_paise BIGINT NOT NULL,
  balance_after_paise BIGINT UNSIGNED NOT NULL,
  reference VARCHAR(140) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  related_id INT UNSIGNED NULL,
  actor_id INT UNSIGNED NULL,
  reason VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY wallet_ledger_reference (reference),
  KEY wallet_ledger_customer (customer_id,id),
  KEY wallet_ledger_date (created_at,id),
  CHECK (delta_paise <> 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wallet_recharges (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_id INT UNSIGNED NOT NULL,
  request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  status VARCHAR(24) NOT NULL,
  provider_order_id VARCHAR(120) NULL,
  provider_payment_id VARCHAR(120) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY wallet_recharge_request (customer_id,request_key),
  UNIQUE KEY wallet_provider_order (provider_order_id),
  UNIQUE KEY wallet_provider_payment (provider_payment_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wallet_holds (
  ride_id INT UNSIGNED PRIMARY KEY,
  customer_id INT UNSIGNED NOT NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  status VARCHAR(16) NOT NULL,
  KEY wallet_hold_customer (customer_id,status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wallet_refunds (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  recharge_id INT UNSIGNED NOT NULL UNIQUE,
  amount_paise BIGINT UNSIGNED NOT NULL,
  actor_id INT UNSIGNED NOT NULL,
  reason VARCHAR(500) NOT NULL,
  status VARCHAR(24) NOT NULL,
  provider_refund_id VARCHAR(120) NULL UNIQUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wallet_provider_events (
  event_id VARCHAR(140) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  event_type VARCHAR(50) NOT NULL,
  recharge_id INT UNSIGNED NOT NULL,
  provider_reference VARCHAR(120) NULL,
  payload_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  status VARCHAR(24) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY wallet_event_recharge (recharge_id,created_at)
) ENGINE=InnoDB;

SET @wallet_ddl = IF((SELECT COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='payments' AND COLUMN_NAME='method') = 'enum(''CASH'',''RAZORPAY'')',
 'ALTER TABLE payments MODIFY method ENUM(''CASH'',''RAZORPAY'',''WALLET'') NOT NULL', 'SELECT 1');
PREPARE wallet_stmt FROM @wallet_ddl;
EXECUTE wallet_stmt;
DEALLOCATE PREPARE wallet_stmt;

SET @wallet_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payments' AND COLUMN_NAME='cash_request_key')=0,
 'ALTER TABLE payments ADD cash_request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL', 'SELECT 1');
PREPARE wallet_stmt FROM @wallet_ddl;
EXECUTE wallet_stmt;
DEALLOCATE PREPARE wallet_stmt;
SET @wallet_ddl = IF((SELECT COUNT(*) FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payments' AND INDEX_NAME='payment_cash_request')=0,
 'ALTER TABLE payments ADD UNIQUE INDEX payment_cash_request (ride_id,cash_request_key)', 'SELECT 1');
PREPARE wallet_stmt FROM @wallet_ddl;
EXECUTE wallet_stmt;
DEALLOCATE PREPARE wallet_stmt;
