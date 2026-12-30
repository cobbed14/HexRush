-- SnowRush 后端建表脚本（MySQL 8，可重复执行；H2 测试以 MySQL 模式运行同一脚本）
-- 说明：推荐生产用 Flyway，此处用 spring.sql.init 保持零额外依赖。

CREATE TABLE IF NOT EXISTS `user` (
    id            BIGINT AUTO_INCREMENT PRIMARY KEY,
    username      VARCHAR(64)  NOT NULL,
    password_hash VARCHAR(100) NOT NULL,
    nickname      VARCHAR(64)  NOT NULL,
    points        INT          NOT NULL DEFAULT 0,
    banned        TINYINT(1)   NOT NULL DEFAULT 0,
    ship_id       VARCHAR(32)  NOT NULL DEFAULT 'feisar',
    sound_volume  INT          NOT NULL DEFAULT 80,
    motion_enabled TINYINT(1)  NOT NULL DEFAULT 1,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_user_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 竞速成绩：只保存 HexGL 已完赛记录；不沿用旧版滑雪的 game_record（避免破坏已有本地数据）。
CREATE TABLE IF NOT EXISTS `race_record` (
    id             BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id        BIGINT       NOT NULL,
    track          VARCHAR(16)  NOT NULL DEFAULT 'aurora',
    mode           VARCHAR(16)  NOT NULL,
    total_ms       BIGINT       NOT NULL,
    best_lap_ms    BIGINT       NOT NULL,
    laps           INT          NOT NULL,
    top_speed_kph  INT          NOT NULL DEFAULT 0,
    boost_count    INT          NOT NULL DEFAULT 0,
    collisions     INT          NOT NULL DEFAULT 0,
    created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_race_record_user FOREIGN KEY (user_id) REFERENCES `user` (id),
    KEY idx_race_track_mode_total (track, mode, total_ms),
    KEY idx_race_track_mode_lap (track, mode, best_lap_ms),
    KEY idx_race_user_track_mode (user_id, track, mode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- v7.2 皮肤商店：已兑换皮肤。星星不单独记账（由各赛制个人最佳按阈值派生，只会增加不会丢失），
-- 已花费星星 = 本表 price_paid 之和；可用余额 = 已获得星星 - 已花费星星。
CREATE TABLE IF NOT EXISTS `user_skin` (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id     BIGINT      NOT NULL,
    skin_id     VARCHAR(32) NOT NULL,
    price_paid  INT         NOT NULL DEFAULT 0,
    created_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_user_skin_user FOREIGN KEY (user_id) REFERENCES `user` (id),
    UNIQUE KEY uk_user_skin (user_id, skin_id),
    KEY idx_user_skin_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `admin_user` (
    id            BIGINT AUTO_INCREMENT PRIMARY KEY,
    username      VARCHAR(64)  NOT NULL,
    password_hash VARCHAR(100) NOT NULL,
    role          VARCHAR(32)  NOT NULL DEFAULT 'SUPER_ADMIN',
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_admin_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `announcement` (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    title      VARCHAR(128) NOT NULL,
    content    TEXT         NOT NULL,
    admin_id   BIGINT       NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_announcement_admin FOREIGN KEY (admin_id) REFERENCES admin_user (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- v12 游戏信息：管理员可维护并通过公开接口 /api/game/info 查询的非敏感配置。
CREATE TABLE IF NOT EXISTS `game_setting` (
    setting_key   VARCHAR(64)  NOT NULL,
    setting_value VARCHAR(256) NOT NULL,
    updated_by    BIGINT       NULL,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- v12 管理审计：记录管理员对用户、资料、属性、积分、封禁与订单的操作。
CREATE TABLE IF NOT EXISTS `admin_audit_log` (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    admin_id   BIGINT       NOT NULL,
    action     VARCHAR(48)  NOT NULL,
    target     VARCHAR(96)  NOT NULL,
    detail     VARCHAR(512) NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_admin_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- v12 课程模拟支付：订单只用于沙箱演示，不接入真实支付渠道、不诱导真实收款。
CREATE TABLE IF NOT EXISTS `mock_order` (
    id              BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_no        VARCHAR(48)  NOT NULL,
    user_id         BIGINT       NOT NULL,
    product_id      VARCHAR(48)  NOT NULL,
    product_name    VARCHAR(128) NOT NULL,
    amount_cents    INT          NOT NULL,
    status          VARCHAR(16)  NOT NULL,
    idempotency_key VARCHAR(96)  NOT NULL,
    paid_at         DATETIME     NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_mock_order_no (order_no),
    UNIQUE KEY uk_mock_order_idem (user_id, idempotency_key),
    KEY idx_mock_order_user (user_id),
    KEY idx_mock_order_status (status),
    CONSTRAINT fk_mock_order_user FOREIGN KEY (user_id) REFERENCES `user` (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 模拟支付通道流水：对账时与本地已支付订单逐笔核对。
CREATE TABLE IF NOT EXISTS `payment_transaction` (
    id              BIGINT AUTO_INCREMENT PRIMARY KEY,
    txn_no          VARCHAR(64)  NOT NULL,
    order_no        VARCHAR(48)  NOT NULL,
    channel         VARCHAR(24)  NOT NULL DEFAULT 'MOCK_SANDBOX',
    amount_cents    INT          NOT NULL,
    status          VARCHAR(16)  NOT NULL,
    provider_ref    VARCHAR(96)  NOT NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_payment_txn_no (txn_no),
    UNIQUE KEY uk_payment_order_status (order_no, status),
    KEY idx_payment_order (order_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 订单状态机事件：created / payment_succeeded / payment_failed / cancelled / fulfilled / refunded。
CREATE TABLE IF NOT EXISTS `payment_event` (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_no    VARCHAR(48)  NOT NULL,
    from_status VARCHAR(16)  NOT NULL,
    to_status   VARCHAR(16)  NOT NULL,
    event_type  VARCHAR(32)  NOT NULL,
    detail      VARCHAR(512) NOT NULL,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_payment_event_order (order_no, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 支付成功后的数字权益；唯一键保证同一权益只发放一次。
CREATE TABLE IF NOT EXISTS `user_entitlement` (
    id             BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id        BIGINT       NOT NULL,
    product_id     VARCHAR(48)  NOT NULL,
    product_name   VARCHAR(128) NOT NULL,
    source_order_no VARCHAR(48) NOT NULL,
    granted_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_entitlement_user_product (user_id, product_id),
    CONSTRAINT fk_entitlement_user FOREIGN KEY (user_id) REFERENCES `user` (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 运营/财务对账运行记录。
CREATE TABLE IF NOT EXISTS `reconciliation_log` (
    id                   BIGINT AUTO_INCREMENT PRIMARY KEY,
    admin_id             BIGINT       NOT NULL,
    channel              VARCHAR(24)  NOT NULL,
    local_total_cents    INT          NOT NULL,
    channel_total_cents  INT          NOT NULL,
    difference_cents     INT          NOT NULL,
    matched              TINYINT(1)   NOT NULL,
    detail               VARCHAR(512) NOT NULL,
    created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_reconcile_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
