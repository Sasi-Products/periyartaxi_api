-- Periyar Taxi: additive, repeatable Depot-to-Depot migration (MySQL 5.7+/MariaDB with JSON alias).
-- Select the periyar_taxi database in phpMyAdmin before importing.
-- BACK UP YOUR DATABASE FIRST. Does not update past trips or rate amounts.
-- Explicit depot coordinates must be selected on the Branches map after import.

SET @depot_ddl_0 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branches' AND COLUMN_NAME = 'depot_lat') = 0,
  'ALTER TABLE `branches` ADD COLUMN `depot_lat` DOUBLE NULL', 'SELECT ''branches.depot_lat already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_0;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_1 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branches' AND COLUMN_NAME = 'depot_lng') = 0,
  'ALTER TABLE `branches` ADD COLUMN `depot_lng` DOUBLE NULL', 'SELECT ''branches.depot_lng already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_1;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_2 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branches' AND COLUMN_NAME = 'depot_address') = 0,
  'ALTER TABLE `branches` ADD COLUMN `depot_address` VARCHAR(500) NULL', 'SELECT ''branches.depot_address already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_2;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_3 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rides' AND COLUMN_NAME = 'actual_dropoff') = 0,
  'ALTER TABLE `rides` ADD COLUMN `actual_dropoff` JSON NULL', 'SELECT ''rides.actual_dropoff already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_3;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_4 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rides' AND COLUMN_NAME = 'depot_empty_pickup_km') = 0,
  'ALTER TABLE `rides` ADD COLUMN `depot_empty_pickup_km` DECIMAL(10,2) NULL', 'SELECT ''rides.depot_empty_pickup_km already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_4;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_5 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rides' AND COLUMN_NAME = 'depot_passenger_km') = 0,
  'ALTER TABLE `rides` ADD COLUMN `depot_passenger_km` DECIMAL(10,2) NULL', 'SELECT ''rides.depot_passenger_km already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_5;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_6 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rides' AND COLUMN_NAME = 'depot_empty_return_km') = 0,
  'ALTER TABLE `rides` ADD COLUMN `depot_empty_return_km` DECIMAL(10,2) NULL', 'SELECT ''rides.depot_empty_return_km already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_6;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_7 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rides' AND COLUMN_NAME = 'depot_billable_km') = 0,
  'ALTER TABLE `rides` ADD COLUMN `depot_billable_km` DECIMAL(10,2) NULL', 'SELECT ''rides.depot_billable_km already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_7;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

SET @depot_ddl_8 = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rides' AND COLUMN_NAME = 'depot_distance_status') = 0,
  'ALTER TABLE `rides` ADD COLUMN `depot_distance_status` VARCHAR(64) NULL', 'SELECT ''rides.depot_distance_status already exists''');
PREPARE depot_migration_stmt FROM @depot_ddl_8;
EXECUTE depot_migration_stmt;
DEALLOCATE PREPARE depot_migration_stmt;

-- Periyar Taxi | Outstation Multiple Plans, Depot-to-Depot V1
-- Import into your existing `periyar_taxi` DB from phpMyAdmin AFTER BACKUP.
-- Does not modify existing pricing_rules, rides, customers, or saved price snapshots.
-- MySQL 5.7+ / MariaDB 10.2+.
-- Brackets are [min_km, max_km) and [min_hours, max_hours) (upper bounds exclusive).
-- NULL max_km or max_hours = unlimited in that dimension.
-- BELOW/ABOVE is selected from total depot-to-depot billable KM.

CREATE TABLE IF NOT EXISTS `outstation_plans` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `branch_id` INT UNSIGNED NOT NULL,
  `vehicle_type` VARCHAR(40) NOT NULL DEFAULT 'ALL',
  `band` ENUM('BELOW', 'ABOVE') NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `min_km` DECIMAL(10,2) NOT NULL,
  `max_km` DECIMAL(10,2) NULL,
  `min_hours` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `max_hours` DECIMAL(10,2) NULL,
  `included_km` DECIMAL(10,2) NOT NULL,
  `included_hours` DECIMAL(10,2) NOT NULL,
  `base_fare` DECIMAL(12,2) NOT NULL,
  `extra_km` DECIMAL(12,2) NOT NULL,
  `extra_hour` DECIMAL(12,2) NOT NULL,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `outstation_plans_scope` (`branch_id`, `vehicle_type`, `band`, `active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS customer_sessions (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 user_id INT NOT NULL, version INT NOT NULL, generation INT UNSIGNED NOT NULL,
 token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 expires_at DATETIME NOT NULL, revoked_at DATETIME NULL,
 created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
 INDEX customer_sessions_user_id_revoked_at (user_id, revoked_at),
 FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;
