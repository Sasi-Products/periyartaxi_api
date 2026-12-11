-- Additive, repeatable. Run in the existing periyar_taxi database before deploying.
-- Manual location is separate from device GPS and never used for fare telemetry.
CREATE TABLE IF NOT EXISTS `manual_driver_positions` (
  `driver_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `lat` double NOT NULL,
  `lng` double NOT NULL,
  `address` varchar(500) NOT NULL,
  `confirmed_by` int(10) UNSIGNED NOT NULL,
  `confirmed_at` datetime NOT NULL,
  `expires_at` datetime NOT NULL,
  PRIMARY KEY (`driver_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
