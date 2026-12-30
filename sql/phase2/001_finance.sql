-- Additive Phase 2 migration. Execute through the guarded migration runner.
CREATE TABLE trip_financial_snapshots (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 ride_id INT NOT NULL UNIQUE, config_version_id INT NOT NULL, driver_id INT NULL, owner_id INT NULL,
 base_fare DECIMAL(14,2) NULL,
 distance_fare DECIMAL(14,2) NULL,
 package_fare DECIMAL(14,2) NULL,
 hourly_fare DECIMAL(14,2) NULL,
 additional_km DECIMAL(14,2) NULL,
 additional_hours DECIMAL(14,2) NULL,
 empty_pickup DECIMAL(14,2) NULL,
 waiting DECIMAL(14,2) NULL,
 driver_bata DECIMAL(14,2) NULL,
 toll DECIMAL(14,2) NULL,
 parking DECIMAL(14,2) NULL,
 permit DECIMAL(14,2) NULL,
 other_charges DECIMAL(14,2) NULL,
 discounts DECIMAL(14,2) NULL,
 commission_eligible_amount DECIMAL(14,2) NULL,
 taxable_amount DECIMAL(14,2) NULL,
 gst_amount DECIMAL(14,2) NULL,
 cgst_amount DECIMAL(14,2) NULL,
 sgst_amount DECIMAL(14,2) NULL,
 igst_amount DECIMAL(14,2) NULL,
 platform_fee DECIMAL(14,2) NULL,
 platform_fee_gst DECIMAL(14,2) NULL,
 platform_fee_collected DECIMAL(14,2) NULL,
 final_customer_payable DECIMAL(14,2) NULL,
 periyar_commission DECIMAL(14,2) NULL,
 driver_wallet_deduction DECIMAL(14,2) NULL,
 company_collection DECIMAL(14,2) NULL,
 net_retained_by_driver_or_owner DECIMAL(14,2) NULL,
 gst_percentage DECIMAL(5,2) NULL, commission_percentage DECIMAL(5,2) NULL,
 payment_recipient VARCHAR(16) NULL, booking_source VARCHAR(40) NULL,
 calculation JSON NOT NULL, context JSON NOT NULL, approved_by INT NULL, created_at DATETIME NOT NULL,
 CONSTRAINT fk_p2_snapshot_ride FOREIGN KEY(ride_id) REFERENCES rides(id),
 CONSTRAINT fk_p2_snapshot_version FOREIGN KEY(config_version_id) REFERENCES business_financial_settings_versions(id),
 CONSTRAINT fk_p2_snapshot_driver FOREIGN KEY(driver_id) REFERENCES users(id),
 CONSTRAINT fk_p2_snapshot_owner FOREIGN KEY(owner_id) REFERENCES attached_vehicle_owners(id),
 CONSTRAINT fk_p2_snapshot_actor FOREIGN KEY(approved_by) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE trip_wallet_obligations (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, snapshot_id INT NOT NULL UNIQUE, driver_id INT NOT NULL,
 amount DECIMAL(14,2) NOT NULL, status ENUM('PENDING','SETTLED','CANCELLED') NOT NULL DEFAULT 'PENDING',
 ledger_id BIGINT UNSIGNED NULL, settled_at DATETIME NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
 CONSTRAINT fk_p2_obligation_snapshot FOREIGN KEY(snapshot_id) REFERENCES trip_financial_snapshots(id),
 CONSTRAINT fk_p2_obligation_driver FOREIGN KEY(driver_id) REFERENCES users(id),
 CONSTRAINT fk_p2_obligation_ledger FOREIGN KEY(ledger_id) REFERENCES driver_wallet_transactions(id)
) ENGINE=InnoDB;
CREATE TABLE trip_financial_adjustments (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, snapshot_id INT NOT NULL,
 request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 request_hash VARCHAR(64) NOT NULL, kind ENUM('ADJUSTMENT','REVERSAL') NOT NULL,
 reason VARCHAR(1000) NOT NULL, delta JSON NOT NULL, calculation JSON NOT NULL,
 created_by INT NOT NULL, posting_status VARCHAR(32) NOT NULL, created_at DATETIME NOT NULL,
 CONSTRAINT fk_p2_adjustment_snapshot FOREIGN KEY(snapshot_id) REFERENCES trip_financial_snapshots(id),
 CONSTRAINT fk_p2_adjustment_actor FOREIGN KEY(created_by) REFERENCES users(id)
) ENGINE=InnoDB;
ALTER TABLE rides ADD COLUMN phase2_snapshot_id INT NULL, ADD CONSTRAINT fk_p2_ride_snapshot FOREIGN KEY(phase2_snapshot_id) REFERENCES trip_financial_snapshots(id);
CREATE TRIGGER p2_trip_financial_snapshots_update BEFORE UPDATE ON trip_financial_snapshots FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Financial history is append-only';
CREATE TRIGGER p2_trip_financial_snapshots_delete BEFORE DELETE ON trip_financial_snapshots FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Financial history is append-only';
CREATE TRIGGER p2_trip_financial_adjustments_update BEFORE UPDATE ON trip_financial_adjustments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Financial history is append-only';
CREATE TRIGGER p2_trip_financial_adjustments_delete BEFORE DELETE ON trip_financial_adjustments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Financial history is append-only';
