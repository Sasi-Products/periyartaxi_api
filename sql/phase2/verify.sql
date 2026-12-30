SHOW TABLES LIKE 'trip_financial%';
SHOW COLUMNS FROM rides LIKE 'phase2_snapshot_id';
SELECT status,COUNT(*),SUM(amount) FROM trip_wallet_obligations GROUP BY status;
SELECT name,applied_at,preservation_report FROM periyar_schema_migrations WHERE name='phase2_finance_v1';
