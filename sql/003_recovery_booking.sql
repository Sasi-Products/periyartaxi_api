-- Apply after the Phase 01 and 03 migrations. Existing ride records are preserved.
SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='rides' AND column_name='booking_request_key')=0,
  'ALTER TABLE rides ADD COLUMN booking_request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL','SELECT 1');
PREPARE phase04_stmt FROM @ddl;
EXECUTE phase04_stmt;
DEALLOCATE PREPARE phase04_stmt;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='rides' AND column_name='booking_request_hash')=0,
  'ALTER TABLE rides ADD COLUMN booking_request_hash VARCHAR(64) NULL','SELECT 1');
PREPARE phase04_stmt FROM @ddl;
EXECUTE phase04_stmt;
DEALLOCATE PREPARE phase04_stmt;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='rides' AND column_name='stops')=0,
  'ALTER TABLE rides ADD COLUMN stops JSON NULL','SELECT 1');
PREPARE phase04_stmt FROM @ddl;
EXECUTE phase04_stmt;
DEALLOCATE PREPARE phase04_stmt;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='rides' AND column_name='payment_preference')=0,
  'ALTER TABLE rides ADD COLUMN payment_preference VARCHAR(12) NULL','SELECT 1');
PREPARE phase04_stmt FROM @ddl;
EXECUTE phase04_stmt;
DEALLOCATE PREPARE phase04_stmt;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='rides' AND column_name='open_destination')=0,
  'ALTER TABLE rides ADD COLUMN open_destination TINYINT(1) NOT NULL DEFAULT 0','SELECT 1');
PREPARE phase04_stmt FROM @ddl;
EXECUTE phase04_stmt;
DEALLOCATE PREPARE phase04_stmt;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='rides' AND column_name='route_revision')=0,
  'ALTER TABLE rides ADD COLUMN route_revision INT UNSIGNED NOT NULL DEFAULT 0','SELECT 1');
PREPARE phase04_stmt FROM @ddl;
EXECUTE phase04_stmt;
DEALLOCATE PREPARE phase04_stmt;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='rides' AND index_name='rides_creator_request')=0,
  'ALTER TABLE rides ADD UNIQUE INDEX rides_creator_request (created_by, booking_request_key)','SELECT 1');
PREPARE phase04_stmt FROM @ddl;
EXECUTE phase04_stmt;
DEALLOCATE PREPARE phase04_stmt;
