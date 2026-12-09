-- Use after 001_recovery_runtime.sql, with the Periyar Taxi database selected.
SET @places_ddl = IF(
  (SELECT COUNT(*) FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'saved_places' AND column_name = 'place_id') = 0,
  'ALTER TABLE saved_places ADD COLUMN place_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL',
  'SELECT ''saved_places.place_id already exists''');
PREPARE places_stmt FROM @places_ddl;
EXECUTE places_stmt;
DEALLOCATE PREPARE places_stmt;
