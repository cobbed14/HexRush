# 数据库运维手册（MySQL 8 生产 / H2 本地演示）

## 1. 双运行模式与边界

- **本地演示与桌面房主模式**：H2 文件库（MySQL 兼容模式），持久化到进程工作目录的 `data/snowrush.mv.db` 或桌面 `userData/lan-server/db/`。不需要 MySQL，但不是公网生产部署。
- **正式 MySQL 模式**：MySQL 8.0，`utf8mb4` / `utf8mb4_0900_ai_ci`，InnoDB，JDBC 驱动 `mysql-connector-j`，连接池 HikariCP。
- 手机手柄不直连数据库；手机只访问后端 REST/WSS 或局域网配对服务。

## 2. 建库、导入与最小权限账号

```bash
mysql -h 127.0.0.1 -u root -p < database/00_create_database_mysql8.sql
mysql -h 127.0.0.1 -u root -p snowrush < database/01_schema_v12.sql
mysql -h 127.0.0.1 -u root -p snowrush < database/02_initial_data.sql
```

从 v11.1（提交 `0a3cbde`）升级已有 MySQL 库：

```bash
mysql -h 127.0.0.1 -u root -p snowrush < database/03_upgrade_mysql_v11_to_v12.sql
```

业务账号最小授权（口令由运维人员在交互终端设置，不写进文件）：

```sql
CREATE USER 'snowrush_app'@'127.0.0.1' IDENTIFIED BY '在此交互替换为强随机口令';
GRANT SELECT, INSERT, UPDATE, DELETE ON `snowrush`.* TO 'snowrush_app'@'127.0.0.1';
```

应用默认 `spring.sql.init.mode=always` 会执行 `CREATE TABLE IF NOT EXISTS` 和种子防重插入；若希望运行期账号完全没有 DDL 权限，可在预建全部表后设置 `SPRING_SQL_INIT_MODE=never`，并在部署流水线用受控 DBA 账号执行 `database/` 脚本。当前版本未引入 Flyway/Liquibase，使用 `database/03_upgrade...sql` + 幂等 `SchemaUpgrader` 作为迁移机制（这是与理想 Flyway 规范的偏差，已如实记录）。

## 3. 环境变量（禁止把真实口令写进仓库）

| 环境变量 | 示例/说明 |
|---|---|
| `DB_URL` | `jdbc:mysql://127.0.0.1:3306/snowrush?useSSL=false&serverTimezone=UTC&characterEncoding=utf8`（同机；跨机开启 MySQL SSL） |
| `DB_USER` | `snowrush_app` |
| `DB_PASSWORD` | 环境注入强口令 |
| `JWT_SECRET` | 环境注入至少 32 字节随机串；桌面房主模式自动生成并保存在 `userData` |
| `SSL_KEYSTORE_PASSWORD` / `GATEWAY_SSL_PASSWORD` | PKCS12 口令，环境注入 |
| `SPRING_SQL_INIT_MODE` | 预建表生产环境可设 `never` |

## 4. 核心表与索引

- `user`：账号唯一键 `uk_user_username(username)`；`points`、`banned`、`ship_id`、`sound_volume`、`motion_enabled`。
- `race_record`：外键 `user_id -> user.id`；索引 `(track,mode,total_ms)`、`(track,mode,best_lap_ms)`、`(user_id,track,mode)`。
- `user_skin`：唯一键 `(user_id,skin_id)`；`price_paid` 表示消耗星星数，模拟支付解锁飞船时记 0，避免二次扣星。
- `game_setting`：管理员维护的游戏名称、赛季说明、推荐赛道、默认房间人数、公告提示；公开只读接口 `GET /api/game/info`。
- `admin_audit_log`：管理员修改资料/属性/积分/封禁/游戏信息/口令/对账的审计轨迹，索引 `created_at`。
- `mock_order`：订单状态与幂等键；唯一键 `(user_id,idempotency_key)`、`order_no`；索引 `status`。
- `payment_transaction`：模拟通道流水；`txn_no` 唯一、`(order_no,status)` 唯一防重复成功记账。
- `payment_event`：订单状态转换事件流，索引 `(order_no,id)`。
- `user_entitlement`：数字权益凭证，唯一键 `(user_id,product_id)`；与 `user_skin` 同事务写入。
- `reconciliation_log`：对账差额与结果历史，索引 `created_at`。
- `announcement`：运营/管理员公告。

## 5. 备份、恢复与演练

### H2 本地演示库

脚本会停止本地演示进程（若正在运行）→ 压缩 `h2/` 目录 → 写 SHA-256 清单 → 原状态自动重启：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/acceptance/backup-db.ps1 -Mode H2 -DataDir D:\hexrush-data
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/acceptance/restore-db.ps1 -BackupZip D:\backups\h2-backup-YYYYMMDD-HHMMSS.zip -DataDir D:\hexrush-data
```

恢复脚本会先给当前数据再做一个 pre-restore 备份，旧目录移动到 `h2.before-restore-*` 而不直接删除；启动后通过 `/api/game/info` 就绪检查确认服务恢复。

### MySQL 8

使用 `scripts/acceptance/backup-db.ps1 -Mode MySQL`（内部调用 `mysqldump --single-transaction --routines --triggers` 并通过 `MYSQL_PWD` 临时传递环境口令，不把口令放到命令行参数）。恢复建议先恢复到同版本隔离库验证表数、外键和样本行数，再切换业务连接。保留策略建议：日备保留 14 天、周备保留 8 周，异地/异盘保存，备份文件权限仅运维可读。

## 6. 慢查询、日志与监控

- 本地演示后端日志：`DataDir/logs/backend.out.log`、`backend.err.log`；桌面房主内嵌后端：`userData/lan-server/lan-host.log`（超过 8 MB 截断旧日志）+ 运营端内存环形日志视图。
- MySQL 慢查询建议（在 `my.ini` 的 `[mysqld]` 段配置后重启或在线设置）：

```sql
SET GLOBAL slow_query_log = ON;
SET GLOBAL long_query_time = 1;
SET GLOBAL log_queries_not_using_indexes = ON;
```

- 运营端 `/ops` 每 10 秒刷新，展示 JDBC `SELECT 1` 存活、Netty 网关状态与活跃连接、房间数、注册/正常用户、订单状态与模拟流水金额、权益发放数、最近日志与审计。`/ops/metrics` 可接入外部巡检脚本。
- 高频传感器帧只走 Netty/WS 实时转发，**默认不入库**；数据库只存账号、成绩摘要、皮肤权益、订单与管理审计等低频数据。
