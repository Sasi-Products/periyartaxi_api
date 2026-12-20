CREATE TABLE IF NOT EXISTS driver_wallets (
 driver_id INT UNSIGNED PRIMARY KEY, available_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
 pending_payout_balance DECIMAL(14,2) NOT NULL DEFAULT 0, total_earned DECIMAL(14,2) NOT NULL DEFAULT 0,
 currency CHAR(3) NOT NULL DEFAULT 'INR', updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK (available_balance>=0 AND pending_payout_balance>=0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS driver_wallet_transactions (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, driver_id INT UNSIGNED NOT NULL,
 type ENUM('TRIP_EARNING','DEPOSIT','WITHDRAWAL','INCENTIVE','DEDUCTION') NOT NULL,
 direction ENUM('CREDIT','DEBIT') NOT NULL, amount DECIMAL(14,2) NOT NULL,
 status ENUM('PENDING','COMPLETED','REJECTED','FAILED') NOT NULL,
 reference_id VARCHAR(120) NOT NULL, note VARCHAR(500), provider_order_id VARCHAR(120) UNIQUE,
 provider_payment_id VARCHAR(120) UNIQUE, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY driver_wallet_reference(driver_id,type,reference_id), KEY driver_wallet_date(driver_id,created_at),
 CHECK(amount>0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS driver_payout_requests (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, driver_id INT UNSIGNED NOT NULL,
 amount DECIMAL(14,2) NOT NULL, method ENUM('UPI','BANK_TRANSFER') NOT NULL,
 upi_id VARCHAR(120), account_number VARCHAR(40), ifsc_code VARCHAR(11), account_holder_name VARCHAR(140),
 status ENUM('PENDING','APPROVED','PAID','REJECTED') NOT NULL DEFAULT 'PENDING',
 admin_note VARCHAR(500), processed_by INT UNSIGNED, processed_at DATETIME,
 payment_reference VARCHAR(120) UNIQUE, request_key VARCHAR(64) NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY driver_payout_request(driver_id,request_key), KEY payout_status(status,id), CHECK(amount>0)
) ENGINE=InnoDB;
