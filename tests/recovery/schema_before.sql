-- Empty baseline schema for isolated testing only.
CREATE TABLE `assignments` (
  `id` int(11) NOT NULL,
  `driver_id` int(10) UNSIGNED NOT NULL,
  `vehicle_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `starts_at` datetime NOT NULL,
  `ends_at` datetime NOT NULL,
  `active` tinyint(1) DEFAULT 1,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `attendance` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED DEFAULT NULL,
  `day` date NOT NULL,
  `check_in_at` datetime DEFAULT NULL,
  `check_out_at` datetime DEFAULT NULL,
  `status` enum('PRESENT','ABSENT','LEAVE','HALF_DAY') DEFAULT 'PRESENT',
  `notes` text DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `audit_logs` (
  `id` int(11) NOT NULL,
  `actor_id` int(10) UNSIGNED DEFAULT NULL,
  `action` varchar(120) NOT NULL,
  `entity` varchar(80) DEFAULT NULL,
  `entity_id` varchar(80) DEFAULT NULL,
  `before` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`before`)),
  `after` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`after`)),
  `ip` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `branches` (
  `id` int(11) NOT NULL,
  `name` varchar(150) NOT NULL,
  `code` varchar(32) NOT NULL,
  `center_lat` double DEFAULT NULL,
  `center_lng` double DEFAULT NULL,
  `polygon` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`polygon`)),
  `active` tinyint(1) DEFAULT 1,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `customer_profiles` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED DEFAULT NULL,
  `created_via` enum('APP','ADMIN','SUPER_ADMIN','LEGACY') NOT NULL DEFAULT 'LEGACY',
  `created_by` int(10) UNSIGNED DEFAULT NULL,
  `customer_type` enum('INDIVIDUAL','BUSINESS') NOT NULL DEFAULT 'INDIVIDUAL',
  `address` text DEFAULT NULL,
  `alternate_mobile` varchar(20) DEFAULT NULL,
  `preferred_language` enum('TAMIL','ENGLISH','OTHER') NOT NULL DEFAULT 'TAMIL',
  `notes` text DEFAULT NULL,
  `mobile_verified_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `driver_locations` (
  `id` int(11) NOT NULL,
  `driver_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED DEFAULT NULL,
  `lat` double NOT NULL,
  `lng` double NOT NULL,
  `accuracy` float DEFAULT NULL,
  `speed` float DEFAULT NULL,
  `heading` float DEFAULT NULL,
  `reported_at` datetime NOT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `driver_monthly_marks` (
  `id` int(11) NOT NULL,
  `driver_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `month` varchar(7) NOT NULL,
  `punctuality` tinyint(3) UNSIGNED NOT NULL,
  `customer_service` tinyint(3) UNSIGNED NOT NULL,
  `safety` tinyint(3) UNSIGNED NOT NULL,
  `vehicle_care` tinyint(3) UNSIGNED NOT NULL,
  `attendance` tinyint(3) UNSIGNED NOT NULL,
  `total` decimal(4,2) NOT NULL,
  `notes` text DEFAULT NULL,
  `marked_by` int(10) UNSIGNED DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `driver_profiles` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `kind` enum('ACTING','PERMANENT') DEFAULT 'PERMANENT',
  `license_number` varchar(100) DEFAULT NULL,
  `license_expiry` date DEFAULT NULL,
  `aadhaar_last4` varchar(4) DEFAULT NULL,
  `documents` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`documents`)),
  `verification` enum('NOT_SUBMITTED','PENDING','APPROVED','REJECTED') DEFAULT 'NOT_SUBMITTED',
  `verification_note` text DEFAULT NULL,
  `verified_by` int(10) UNSIGNED DEFAULT NULL,
  `home_lat` double DEFAULT NULL,
  `home_lng` double DEFAULT NULL,
  `available` tinyint(1) DEFAULT 0,
  `salary_type` enum('MONTHLY','WEEKLY','DAILY','PER_TRIP','HOURLY') DEFAULT 'MONTHLY',
  `salary_rate` decimal(12,2) DEFAULT 0.00,
  `employee_code` varchar(24) DEFAULT NULL,
  `email` varchar(160) DEFAULT NULL,
  `date_of_birth` date DEFAULT NULL,
  `joined_on` date DEFAULT NULL,
  `experience_years` smallint(5) UNSIGNED DEFAULT NULL,
  `license_classes` varchar(150) DEFAULT NULL,
  `permanent_address` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`permanent_address`)),
  `temporary_address` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`temporary_address`)),
  `emergency_name` varchar(140) DEFAULT NULL,
  `emergency_mobile` varchar(20) DEFAULT NULL,
  `emergency_relation` varchar(60) DEFAULT NULL,
  `blood_group` varchar(12) DEFAULT NULL,
  `languages` varchar(160) DEFAULT NULL,
  `reference_name` varchar(140) DEFAULT NULL,
  `reference_mobile` varchar(20) DEFAULT NULL,
  `background_check_status` enum('NOT_STARTED','PENDING','CLEARED','FLAGGED') DEFAULT 'NOT_STARTED',
  `background_check_date` date DEFAULT NULL,
  `onboarding_note` text DEFAULT NULL,
  `document_files` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`document_files`)),
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  `emergency_contacts` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`emergency_contacts`)),
  `admin_enabled` tinyint(1) NOT NULL DEFAULT 1,
  `overtime_rate` decimal(12,2) NOT NULL DEFAULT 0.00,
  `rent_capabilities` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`rent_capabilities`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `driver_shifts` (
  `id` int(11) NOT NULL,
  `driver_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `starts_at` datetime NOT NULL,
  `ends_at` datetime DEFAULT NULL,
  `active` tinyint(1) DEFAULT 1,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `expenses` (
  `id` int(11) NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `vehicle_id` int(10) UNSIGNED DEFAULT NULL,
  `driver_id` int(10) UNSIGNED DEFAULT NULL,
  `category` varchar(60) NOT NULL,
  `description` text DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `expense_date` date NOT NULL,
  `created_by` int(10) UNSIGNED DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `fcm_devices` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `token` varchar(512) NOT NULL,
  `platform` varchar(20) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `local_packages` (
  `id` int(11) NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `name` varchar(120) NOT NULL,
  `hours` float NOT NULL,
  `kms` float NOT NULL,
  `base_fare` decimal(12,2) NOT NULL,
  `extra_hour` decimal(12,2) NOT NULL,
  `extra_km` decimal(12,2) NOT NULL,
  `active` tinyint(1) DEFAULT 1,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  `vehicle_type` varchar(40) NOT NULL DEFAULT 'ALL'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `notifications` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `title` varchar(180) NOT NULL,
  `body` text DEFAULT NULL,
  `data` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`data`)),
  `read_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `otps` (
  `id` int(11) NOT NULL,
  `mobile` varchar(20) NOT NULL,
  `code_hash` varchar(255) NOT NULL,
  `expires_at` datetime NOT NULL,
  `attempts` int(11) DEFAULT 0,
  `used_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `payments` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `customer_id` int(10) UNSIGNED DEFAULT NULL,
  `collected_by` int(10) UNSIGNED DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `method` enum('CASH','RAZORPAY') NOT NULL,
  `status` enum('CREATED','SUCCESS','FAILED','REVERSED') DEFAULT 'CREATED',
  `provider_order_id` varchar(120) DEFAULT NULL,
  `provider_payment_id` varchar(120) DEFAULT NULL,
  `reconciled_at` datetime DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `payroll` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED DEFAULT NULL,
  `period` varchar(12) NOT NULL,
  `base_amount` decimal(12,2) DEFAULT 0.00,
  `incentives` decimal(12,2) DEFAULT 0.00,
  `deductions` decimal(12,2) DEFAULT 0.00,
  `net_amount` decimal(12,2) DEFAULT 0.00,
  `status` enum('DRAFT','APPROVED','PAID') DEFAULT 'DRAFT',
  `paid_at` datetime DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  `overtime_hours` decimal(8,2) DEFAULT 0.00,
  `overtime_rate` decimal(12,2) DEFAULT 0.00,
  `overtime_amount` decimal(12,2) DEFAULT 0.00,
  `payment_method` enum('CASH','BANK_TRANSFER','UPI','CHEQUE') DEFAULT NULL,
  `payment_reference` varchar(140) DEFAULT NULL,
  `payment_notes` text DEFAULT NULL,
  `paid_by` int(10) UNSIGNED DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `pricing_rules` (
  `id` int(11) NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `service` varchar(32) NOT NULL,
  `config` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`config`)),
  `version` int(11) DEFAULT 1,
  `active` tinyint(1) DEFAULT 1,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  `vehicle_type` varchar(40) NOT NULL DEFAULT 'ALL'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `reviews` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `customer_id` int(10) UNSIGNED NOT NULL,
  `rating` int(11) NOT NULL,
  `comment` text DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `rides` (
  `id` int(11) NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `customer_id` int(10) UNSIGNED DEFAULT NULL,
  `guest_name` varchar(140) DEFAULT NULL,
  `guest_mobile` varchar(20) DEFAULT NULL,
  `service` varchar(32) NOT NULL,
  `trip_mode` enum('ONE_WAY','ROUND_TRIP') DEFAULT 'ONE_WAY',
  `package_id` int(10) UNSIGNED DEFAULT NULL,
  `vehicle_type` varchar(40) DEFAULT NULL,
  `required_drivers` int(11) DEFAULT 1,
  `pickup` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`pickup`)),
  `dropoff` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`dropoff`)),
  `pickup_address` text DEFAULT NULL,
  `dropoff_address` text DEFAULT NULL,
  `distance_km` float DEFAULT NULL,
  `duration_minutes` float DEFAULT NULL,
  `scheduled_at` datetime DEFAULT NULL,
  `return_at` datetime DEFAULT NULL,
  `status` enum('REQUESTED','SEARCHING','OFFERED','ASSIGNED','ARRIVING','IN_PROGRESS','COMPLETED','CANCELLED','NO_DRIVER') DEFAULT 'REQUESTED',
  `assigned_driver_id` int(10) UNSIGNED DEFAULT NULL,
  `vehicle_id` int(10) UNSIGNED DEFAULT NULL,
  `quote` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`quote`)),
  `estimated_fare` decimal(12,2) DEFAULT 0.00,
  `final_fare` decimal(12,2) DEFAULT NULL,
  `payment_status` enum('UNPAID','PARTIAL','PAID') DEFAULT 'UNPAID',
  `start_otp_hash` varchar(255) DEFAULT NULL,
  `started_at` datetime DEFAULT NULL,
  `ended_at` datetime DEFAULT NULL,
  `cancelled_at` datetime DEFAULT NULL,
  `cancel_reason` text DEFAULT NULL,
  `created_by` int(10) UNSIGNED DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `metadata` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`metadata`)),
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  `customer_vehicle` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`customer_vehicle`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `ride_charges` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `type` enum('DRIVER_BETA','TOLL','PARKING','FOOD','HILL','WAITING','EXTRA_KM','OTHER') NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `note` text DEFAULT NULL,
  `created_by` int(10) UNSIGNED DEFAULT NULL,
  `approved_by` int(10) UNSIGNED DEFAULT NULL,
  `status` enum('PENDING','APPROVED','REJECTED') DEFAULT 'PENDING',
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `ride_drivers` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `driver_id` int(10) UNSIGNED NOT NULL,
  `vehicle_id` int(10) UNSIGNED DEFAULT NULL,
  `status` enum('ASSIGNED','COMPLETED','REMOVED') DEFAULT 'ASSIGNED',
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `ride_events` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `actor_id` int(10) UNSIGNED DEFAULT NULL,
  `event` varchar(64) NOT NULL,
  `message` text DEFAULT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload`)),
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `ride_gps_samples` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `driver_id` int(10) UNSIGNED DEFAULT NULL,
  `vehicle_id` int(10) UNSIGNED DEFAULT NULL,
  `source` enum('DRIVER_PHONE','VEHICLE_GPS') NOT NULL,
  `observed_at` datetime NOT NULL,
  `lat` double NOT NULL,
  `lng` double NOT NULL,
  `speed_kmh` float DEFAULT NULL,
  `accuracy_m` float DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `ride_offers` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `driver_id` int(10) UNSIGNED NOT NULL,
  `vehicle_id` int(10) UNSIGNED DEFAULT NULL,
  `expires_at` datetime NOT NULL,
  `status` enum('PENDING','ACCEPTED','REJECTED','EXPIRED') DEFAULT 'PENDING',
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `ride_otps` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `stage` enum('START','END') NOT NULL,
  `code_hash` varchar(255) NOT NULL,
  `destination_hint` varchar(40) DEFAULT NULL,
  `issued_at` datetime NOT NULL,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `attempts` int(10) UNSIGNED DEFAULT 0,
  `requested_by` int(10) UNSIGNED DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `ride_wait_intervals` (
  `id` int(11) NOT NULL,
  `ride_id` int(10) UNSIGNED NOT NULL,
  `started_at` datetime NOT NULL,
  `ended_at` datetime DEFAULT NULL,
  `reason` varchar(240) NOT NULL,
  `note` text DEFAULT NULL,
  `source` enum('DRIVER','OPERATOR') NOT NULL,
  `status` enum('PENDING','APPROVED','REJECTED') DEFAULT 'PENDING',
  `created_by` int(10) UNSIGNED NOT NULL,
  `reviewed_by` int(10) UNSIGNED DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `saved_places` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `label` varchar(100) DEFAULT NULL,
  `address` text DEFAULT NULL,
  `lat` double DEFAULT NULL,
  `lng` double DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `staff_documents` (
  `id` int(11) NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `category` enum('PHOTO','ID_PROOF','ADDRESS_PROOF','SIGNED_AGREEMENT','BANK_PROOF','QUALIFICATION','OTHER') NOT NULL,
  `original_name` varchar(180) NOT NULL,
  `stored_name` varchar(100) NOT NULL,
  `uploaded_by` int(10) UNSIGNED NOT NULL,
  `description` varchar(400) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `users` (
  `id` int(11) NOT NULL,
  `username` varchar(80) DEFAULT NULL,
  `mobile` varchar(20) DEFAULT NULL,
  `name` varchar(140) NOT NULL,
  `password_hash` varchar(255) DEFAULT NULL,
  `role` enum('SUPER_ADMIN','ADMIN','DRIVER','CUSTOMER') NOT NULL,
  `branch_id` int(10) UNSIGNED DEFAULT NULL,
  `permissions` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`permissions`)),
  `salary_type` enum('MONTHLY','DAILY','PER_TRIP','HOURLY') DEFAULT 'MONTHLY',
  `salary_rate` decimal(12,2) DEFAULT 0.00,
  `active` tinyint(1) DEFAULT 1,
  `token_version` int(11) DEFAULT 0,
  `must_change_password` tinyint(1) DEFAULT 0,
  `verified_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `vehicles` (
  `id` int(11) NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `registration` varchar(30) NOT NULL,
  `brand` varchar(80) DEFAULT NULL,
  `name` varchar(100) DEFAULT NULL,
  `variant` varchar(100) DEFAULT NULL,
  `model_year` int(11) DEFAULT NULL,
  `fuel_type` varchar(60) DEFAULT NULL,
  `seats` int(11) DEFAULT NULL,
  `type` varchar(40) NOT NULL,
  `photos` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`photos`)),
  `documents` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`documents`)),
  `verification` enum('PENDING','APPROVED','REJECTED') DEFAULT 'PENDING',
  `active` tinyint(1) DEFAULT 1,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  `ownership_type` enum('COMPANY','ATTACHED') NOT NULL DEFAULT 'COMPANY',
  `owner_details` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`owner_details`)),
  `attachment_terms` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`attachment_terms`)),
  `chassis_last6` varchar(6) DEFAULT NULL,
  `engine_last6` varchar(6) DEFAULT NULL,
  `registration_date` date DEFAULT NULL,
  `insurance_expiry` date DEFAULT NULL,
  `pollution_expiry` date DEFAULT NULL,
  `permit_expiry` date DEFAULT NULL,
  `fitness_expiry` date DEFAULT NULL,
  `road_tax_expiry` date DEFAULT NULL,
  `odometer_km` float DEFAULT 0,
  `service_due_km` float DEFAULT NULL,
  `service_due_date` date DEFAULT NULL,
  `last_service_at` date DEFAULT NULL,
  `vehicle_status` enum('AVAILABLE','MAINTENANCE','RETIRED') DEFAULT 'AVAILABLE',
  `insurance_provider` varchar(120) DEFAULT NULL,
  `policy_number` varchar(100) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `videos` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`videos`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `vehicle_odometer_logs` (
  `id` int(11) NOT NULL,
  `vehicle_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `reading_km` float NOT NULL,
  `reading_at` datetime NOT NULL,
  `source` enum('MANUAL','SERVICE','TRIP','INSPECTION') DEFAULT 'MANUAL',
  `note` varchar(500) DEFAULT NULL,
  `created_by` int(10) UNSIGNED NOT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE `vehicle_service_logs` (
  `id` int(11) NOT NULL,
  `vehicle_id` int(10) UNSIGNED NOT NULL,
  `branch_id` int(10) UNSIGNED NOT NULL,
  `service_date` date NOT NULL,
  `category` varchar(60) NOT NULL,
  `workshop` varchar(180) DEFAULT NULL,
  `description` text NOT NULL,
  `odometer_km` float DEFAULT NULL,
  `parts_cost` decimal(12,2) DEFAULT 0.00,
  `labour_cost` decimal(12,2) DEFAULT 0.00,
  `total_cost` decimal(12,2) DEFAULT 0.00,
  `next_service_km` float DEFAULT NULL,
  `next_service_date` date DEFAULT NULL,
  `invoice_document` varchar(255) DEFAULT NULL,
  `expense_id` int(10) UNSIGNED DEFAULT NULL,
  `created_by` int(10) UNSIGNED NOT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
ALTER TABLE `assignments`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `attendance`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `audit_logs`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `branches`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `code` (`code`);
ALTER TABLE `customer_profiles`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `user_id` (`user_id`),
  ADD KEY `customer_profiles_branch_id` (`branch_id`);
ALTER TABLE `driver_locations`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `driver_id` (`driver_id`);
ALTER TABLE `driver_monthly_marks`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uq_driver_monthly_marks_driver_month` (`driver_id`,`month`);
ALTER TABLE `driver_profiles`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `user_id` (`user_id`),
  ADD UNIQUE KEY `employee_code` (`employee_code`);
ALTER TABLE `driver_shifts`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `expenses`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `fcm_devices`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `token` (`token`);
ALTER TABLE `local_packages`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `notifications`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `otps`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `payments`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `provider_payment_id` (`provider_payment_id`);
ALTER TABLE `payroll`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `pricing_rules`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `reviews`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `ride_id` (`ride_id`);
ALTER TABLE `rides`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `ride_charges`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `ride_drivers`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `ride_events`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `ride_gps_samples`
  ADD PRIMARY KEY (`id`),
  ADD KEY `ride_gps_samples_ride_id_observed_at` (`ride_id`,`observed_at`);
ALTER TABLE `ride_offers`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `ride_otps`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `ride_otps_ride_id_stage` (`ride_id`,`stage`);
ALTER TABLE `ride_wait_intervals`
  ADD PRIMARY KEY (`id`),
  ADD KEY `ride_wait_intervals_ride_id_started_at` (`ride_id`,`started_at`);
ALTER TABLE `saved_places`
  ADD PRIMARY KEY (`id`);
ALTER TABLE `staff_documents`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_staff_documents_user_id` (`user_id`);
ALTER TABLE `users`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `username` (`username`),
  ADD UNIQUE KEY `mobile` (`mobile`);
ALTER TABLE `vehicles`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `registration` (`registration`);
ALTER TABLE `vehicle_odometer_logs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `vehicle_odometer_logs_vehicle_id_reading_at` (`vehicle_id`,`reading_at`);
ALTER TABLE `vehicle_service_logs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `vehicle_service_logs_vehicle_id_service_date` (`vehicle_id`,`service_date`);
ALTER TABLE `assignments`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `attendance`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `audit_logs`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `branches`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `customer_profiles`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `driver_locations`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `driver_monthly_marks`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `driver_profiles`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `driver_shifts`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `expenses`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `fcm_devices`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `local_packages`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `notifications`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `otps`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `payments`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `payroll`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `pricing_rules`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `reviews`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `rides`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `ride_charges`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `ride_drivers`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `ride_events`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `ride_gps_samples`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `ride_offers`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `ride_otps`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `ride_wait_intervals`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `saved_places`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `staff_documents`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `users`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `vehicles`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `vehicle_odometer_logs`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE `vehicle_service_logs`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;