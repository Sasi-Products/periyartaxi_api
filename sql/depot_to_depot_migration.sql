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

-- Check after import:
SELECT id, name, depot_lat, depot_lng, depot_address FROM branches;
SELECT id, service, depot_billable_km, depot_distance_status FROM rides ORDER BY id DESC LIMIT 10;
