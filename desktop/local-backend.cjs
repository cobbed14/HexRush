'use strict';

// 桌面单人模式 ←→ 内嵌 Java 后端（H2）的桥接工具。
//
// v0.6.1：单人模式的账号、成绩与皮肤统一存进内嵌 Java 后端（userData/admin-server 的 H2 库），
// 与管理员控制台的"用户管理/成绩记录"是同一份数据：主页注册的用户立即可见，管理端改资料/积分/封禁对游戏生效。
// 旧版离线档案（userData/offline-profile.json，scrypt 密码）在首次启动时幂等导入：
//  - 先把用户/成绩/皮肤写入后端（密码为不可登录的占位哈希）；
//  - 用户首次用旧密码登录时，由本模块用 Node crypto.scryptSync 校验，再调用后端 claim 接口改成 BCrypt。
// 独立模块（不依赖 Electron），便于 node:test 直接测试。

const fs = require('node:fs');
const crypto = require('node:crypto');
const { httpRequest, normalizeBaseUrl } = require('./console-host.cjs');

/** 读取旧版离线档案；不存在返回 null，损坏则抛错由调用方提示。 */
function readLegacyProfile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.users)) return null;
    return parsed;
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw new Error(`旧版离线档案无法读取（${file}）：${e.message}`);
  }
}

/** 旧版密码哈希：Node scrypt(password, saltHex, 32) → hex（与 offline-store.cjs 一致）。 */
function legacyPasswordHash(password, saltHex) {
  return crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 32).toString('hex');
}

/** 用旧档案校验用户名/密码；通过时返回该用户对象，否则 null。 */
function verifyLegacyCredentials(profile, rawUsername, rawPassword) {
  if (!profile || !Array.isArray(profile.users)) return null;
  const username = String(rawUsername == null ? '' : rawUsername).trim();
  const password = String(rawPassword == null ? '' : rawPassword);
  if (!username || !password) return null;
  const user = profile.users.find((u) => u && u.username === username);
  if (!user || typeof user.passwordSalt !== 'string' || typeof user.passwordHash !== 'string') return null;
  let actual;
  let expected;
  try {
    actual = crypto.scryptSync(password, Buffer.from(user.passwordSalt, 'hex'), 32);
    expected = Buffer.from(user.passwordHash, 'hex');
  } catch (e) {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  return user;
}

/** 把 offline-profile.json 转成后端 /api/internal/legacy/import 的请求体（按用户名关联，不携带密码）。 */
function buildImportPayload(profile) {
  const nameById = new Map();
  for (const u of (profile && Array.isArray(profile.users) ? profile.users : [])) {
    if (u && Number.isInteger(u.id) && typeof u.username === 'string') nameById.set(u.id, u.username);
  }
  const nameOf = (userId) => nameById.get(userId) || null;
  const users = [];
  for (const u of profile.users) {
    if (!u || typeof u.username !== 'string') continue;
    users.push({
      username: u.username,
      nickname: typeof u.nickname === 'string' ? u.nickname : u.username,
      points: Number.isFinite(Number(u.points)) ? Math.max(0, Math.round(Number(u.points))) : 0,
      createdAt: u.createdAt || null,
    });
  }
  const records = [];
  for (const r of (Array.isArray(profile.records) ? profile.records : [])) {
    const username = r && nameOf(r.userId);
    if (!username) continue;
    records.push({
      username,
      track: r.track || 'aurora',
      mode: r.mode,
      totalMs: r.totalMs,
      bestLapMs: r.bestLapMs,
      laps: r.laps,
      topSpeedKph: r.topSpeedKph,
      boostCount: r.boostCount,
      collisions: r.collisions,
      createdAt: r.createdAt || null,
    });
  }
  const purchases = [];
  for (const p of (Array.isArray(profile.purchases) ? profile.purchases : [])) {
    const username = p && nameOf(p.userId);
    if (!username) continue;
    purchases.push({
      username,
      skinId: p.skinId,
      pricePaid: p.pricePaid,
      createdAt: p.createdAt || null,
    });
  }
  return { users, records, purchases };
}

function parseError(res, fallback) {
  try {
    const json = JSON.parse(res.body);
    if (json && json.message) return String(json.message);
  } catch (e) { /* 非 JSON */ }
  return fallback;
}

/** 幂等导入旧版离线档案到内嵌后端（需本次 console-host 启动生成的 legacyToken）。 */
async function importLegacyProfile(baseUrl, token, profile, { timeoutMs = 15000 } = {}) {
  const payload = buildImportPayload(profile);
  if (!payload.users.length) return { ok: true, usersAdded: 0, recordsAdded: 0, skinsAdded: 0 };
  const res = await httpRequest(`${normalizeBaseUrl(baseUrl)}/api/internal/legacy/import`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Legacy-Token': String(token || ''),
    },
    body: JSON.stringify(payload),
    timeoutMs,
  });
  if (res.statusCode !== 200) {
    throw new Error(`旧版离线档案导入失败（HTTP ${res.statusCode}）：${parseError(res, '后端拒绝请求')}`);
  }
  return JSON.parse(res.body);
}

/** 旧密码已由本模块校验通过：让后端把该账号的占位哈希升级为 BCrypt（已认领过则视为成功）。 */
async function claimLegacyAccount(baseUrl, token, username, password, { timeoutMs = 8000 } = {}) {
  const res = await httpRequest(`${normalizeBaseUrl(baseUrl)}/api/internal/legacy/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Legacy-Token': String(token || ''),
    },
    body: JSON.stringify({ username: String(username || '').trim(), password: String(password || '') }),
    timeoutMs,
  });
  if (res.statusCode === 409) return { ok: true, alreadyClaimed: true };
  if (res.statusCode !== 200) {
    throw new Error(`旧版账号密码升级失败（HTTP ${res.statusCode}）：${parseError(res, '后端拒绝请求')}`);
  }
  return JSON.parse(res.body);
}

/** 用 Bearer token 向后端查询当前用户（GET /api/auth/me）：200 返回用户对象，401 返回 null，其他状态抛错。 */
async function fetchBackendUser(baseUrl, authorization, { timeoutMs = 8000 } = {}) {
  const res = await httpRequest(`${normalizeBaseUrl(baseUrl)}/api/auth/me`, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: String(authorization || '') },
    timeoutMs,
  });
  if (res.statusCode === 200) {
    try { return JSON.parse(res.body); } catch (e) { throw new Error('后端返回的用户信息无法解析'); }
  }
  if (res.statusCode === 401) return null;
  throw new Error(`查询用户信息失败（HTTP ${res.statusCode}）：${parseError(res, '后端错误')}`);
}

module.exports = {
  readLegacyProfile,
  legacyPasswordHash,
  verifyLegacyCredentials,
  buildImportPayload,
  importLegacyProfile,
  claimLegacyAccount,
  fetchBackendUser,
};
