-- Read-only prerequisite check; run after selecting your actual Periyar Taxi database.
SELECT DATABASE() AS selected_database;
SELECT table_name,engine FROM information_schema.tables
 WHERE table_schema=DATABASE() AND table_name IN
 ('rides','ride_otps','driver_locations','manual_driver_positions','driver_wallets',
 'driver_wallet_transactions','phase1_upi_destinations','phase1_payment_attempts',
 'phase1_payment_evidence','phase1_payment_events','phase1_payment_exceptions',
 'phase1_utr_claims','trip_financial_snapshots','trip_wallet_obligations',
 'business_financial_settings_versions') ORDER BY table_name;
SELECT table_name,index_name,non_unique,column_name FROM information_schema.statistics
 WHERE table_schema=DATABASE() AND table_name IN ('ride_otps','phase1_payment_attempts','phase1_payment_evidence','phase1_utr_claims','driver_wallet_transactions','trip_wallet_obligations')
 ORDER BY table_name,index_name,seq_in_index;
