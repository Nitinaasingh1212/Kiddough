-- SmartFill – Universal Smart Autofill
-- Hostinger MySQL / MariaDB Schema
-- Import this file into your Hostinger database via phpMyAdmin.

CREATE TABLE IF NOT EXISTS `smartfill_profiles` (
  `id` VARCHAR(100) NOT NULL,
  `profile_name` VARCHAR(150) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 0,
  `profile_data` LONGTEXT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `smartfill_profile_fields` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `profile_id` VARCHAR(100) NOT NULL,
  `profile_name` VARCHAR(150) NOT NULL,
  `field_key` VARCHAR(150) NOT NULL,
  `field_label` VARCHAR(255) NOT NULL,
  `field_value` TEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_profile_field` (`profile_id`, `field_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `smartfill_compatibility_reports` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `hostname` VARCHAR(255) NOT NULL,
  `form_name` VARCHAR(255) NOT NULL,
  `adapter_name` VARCHAR(64) NOT NULL DEFAULT 'generic',
  `total_detected` INT NOT NULL DEFAULT 0,
  `supported_count` INT NOT NULL DEFAULT 0,
  `unsupported_count` INT NOT NULL DEFAULT 0,
  `sensitive_excluded_count` INT NOT NULL DEFAULT 0,
  `average_confidence` DECIMAL(4,2) NOT NULL DEFAULT 0.00,
  `status` VARCHAR(64) NOT NULL DEFAULT 'Testing Required',
  `errors_json` LONGTEXT NULL,
  `report_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_host_form` (`hostname`, `form_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
