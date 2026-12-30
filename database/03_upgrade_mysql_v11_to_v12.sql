-- 将 0a3cbde（v11.1 / 桌面 0.5.0）数据库幂等升级到验收完整版 v12。
-- 在目标库上下文中用 MySQL 8 客户端执行：USE snowrush; SOURCE 03_upgrade_mysql_v11_to_v12.sql;
-- 建议升级前先用 mysqldump 或 backup-db.ps1 备份。

SET @schema_name := DATABASE();

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=@schema_name AND table_name='user' AND column_name='ship_id');
SET @s := IF(@c=0, 'ALTER TABLE `user` ADD COLUMN `ship_id` VARCHAR(32) NOT NULL DEFAULT ''feisar''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=@schema_name AND table_name='user' AND column_name='sound_volume');
SET @s := IF(@c=0, 'ALTER TABLE `user` ADD COLUMN `sound_volume` INT NOT NULL DEFAULT 80', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=@schema_name AND table_name='user' AND column_name='motion_enabled');
SET @s := IF(@c=0, 'ALTER TABLE `user` ADD COLUMN `motion_enabled` TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=@schema_name AND table_name='admin_user' AND column_name='role');
SET @s := IF(@c=0, 'ALTER TABLE `admin_user` ADD COLUMN `role` VARCHAR(32) NOT NULL DEFAULT ''SUPER_ADMIN''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

CREATE TABLE IF NOT EXISTS `game_setting` (
    `setting_key` VARCHAR(64) NOT NULL,
    `setting_value` VARCHAR(256) NOT NULL,
    `updated_by` BIGINT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `admin_audit_log` (
    `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `admin_id` BIGINT NOT NULL,
    `action` VARCHAR(48) NOT NULL,
    `target` VARCHAR(96) NOT NULL,
    `detail` VARCHAR(512) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_admin_audit_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `mock_order` (
    `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `order_no` VARCHAR(48) NOT NULL,
    `user_id` BIGINT NOT NULL,
    `product_id` VARCHAR(48) NOT NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `amount_cents` INT NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `idempotency_key` VARCHAR(96) NOT NULL,
    `paid_at` DATETIME NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY `uk_mock_order_no` (`order_no`),
    UNIQUE KEY `uk_mock_order_idem` (`user_id`, `idempotency_key`),
    KEY `idx_mock_order_user` (`user_id`),
    KEY `idx_mock_order_status` (`status`),
    CONSTRAINT `fk_mock_order_user` FOREIGN KEY (`user_id`) REFERENCES `user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `payment_transaction` (
    `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `txn_no` VARCHAR(64) NOT NULL,
    `order_no` VARCHAR(48) NOT NULL,
    `channel` VARCHAR(24) NOT NULL DEFAULT 'MOCK_SANDBOX',
    `amount_cents` INT NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `provider_ref` VARCHAR(96) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY `uk_payment_txn_no` (`txn_no`),
    UNIQUE KEY `uk_payment_order_status` (`order_no`, `status`),
    KEY `idx_payment_order` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `payment_event` (
    `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `order_no` VARCHAR(48) NOT NULL,
    `from_status` VARCHAR(16) NOT NULL,
    `to_status` VARCHAR(16) NOT NULL,
    `event_type` VARCHAR(32) NOT NULL,
    `detail` VARCHAR(512) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_payment_event_order` (`order_no`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `user_entitlement` (
    `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `user_id` BIGINT NOT NULL,
    `product_id` VARCHAR(48) NOT NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `source_order_no` VARCHAR(48) NOT NULL,
    `granted_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY `uk_entitlement_user_product` (`user_id`, `product_id`),
    CONSTRAINT `fk_entitlement_user` FOREIGN KEY (`user_id`) REFERENCES `user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `reconciliation_log` (
    `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `admin_id` BIGINT NOT NULL,
    `channel` VARCHAR(24) NOT NULL,
    `local_total_cents` INT NOT NULL,
    `channel_total_cents` INT NOT NULL,
    `difference_cents` INT NOT NULL,
    `matched` TINYINT(1) NOT NULL,
    `detail` VARCHAR(512) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_reconcile_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 应用启动时 SchemaUpgrader 也会幂等检查列与索引；本脚本用于显式 DBA 迁移与留档。
