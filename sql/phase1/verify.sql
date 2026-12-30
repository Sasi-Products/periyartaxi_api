SELECT business_model,COUNT(*) FROM driver_profiles GROUP BY business_model;
SELECT COUNT(*) AS settings_versions FROM business_financial_settings_versions;
SELECT id,effective_at,updated_by,reason FROM business_financial_settings_versions ORDER BY id;
SELECT COUNT(*) AS ride_count FROM rides;
