-- MySQL 8.0 建库脚本（使用有建库权限的管理员账号执行；业务账号最小授权见 database-operations.md）
CREATE DATABASE IF NOT EXISTS `snowrush`
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

-- 最小权限账号模板：请先替换 __SET_STRONG_PASSWORD__ 为不少于 16 位的随机强口令。
-- 生产环境禁止应用使用 root 连接，不要把真实口令提交到 Git。
-- CREATE USER IF NOT EXISTS 'snowrush_app'@'127.0.0.1' IDENTIFIED BY '__SET_STRONG_PASSWORD__';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `snowrush`.* TO 'snowrush_app'@'127.0.0.1';
-- 建表由 schema.sql / 迁移脚本或受控部署账号执行；运行期账号如已预建全部表无需 ALTER/DROP 权限。
