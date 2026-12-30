import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runtimeArtifacts } from '../lan-host.cjs';

const require = createRequire(import.meta.url);
const {
  readLegacyProfile, legacyPasswordHash, verifyLegacyCredentials, buildImportPayload,
  importLegacyProfile, claimLegacyAccount, fetchBackendUser,
} = require('../local-backend.cjs');
const { startConsoleHost, adminLogin, httpRequest } = require('../console-host.cjs');
const { startGameServer } = require('../server.cjs');
const { createStore } = require('../offline-store.cjs');

const here = path.dirname(fileURLToPath(import.meta.url));
const runtimeDir = path.resolve(here, '..', 'runtime');
const hasRuntime = (() => { try { runtimeArtifacts(runtimeDir); return true; } catch (e) { return false; } })();

function makeLegacyProfile() {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    users: [{
      id: 1,
      username: 'legacy_ace',
      nickname: '老车手',
      passwordSalt: salt,
      passwordHash: legacyPasswordHash('oldpass123', salt),
      points: 65,
      createdAt: '2026-01-02T03:04:05.000Z',
    }],
    records: [{
      userId: 1, track: 'aurora', mode: 'sprint', totalMs: 94584, bestLapMs: 30120, laps: 3,
      topSpeedKph: 812, boostCount: 7, collisions: 1, createdAt: '2026-01-02T03:10:00.000Z',
    }],
    purchases: [{ userId: 1, skinId: 'ship03', pricePaid: 120, createdAt: '2026-01-02T03:11:00.000Z' }],
  };
}

function makeGameDir(root) {
  const gameDir = path.join(root, 'game');
  fs.mkdirSync(gameDir, { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'index.html'), '<!doctype html><title>HexRush</title>', 'utf8');
  return gameDir;
}

test('旧版档案工具：scrypt 校验与原 offline-store 档案格式一致，格式损坏/缺失有明确行为', () => {
  const profile = makeLegacyProfile();
  const user = profile.users[0];
  assert.equal(user.passwordHash, crypto.scryptSync('oldpass123', Buffer.from(user.passwordSalt, 'hex'), 32).toString('hex'));
  assert.equal(verifyLegacyCredentials(profile, 'legacy_ace', 'oldpass123').username, 'legacy_ace');
  assert.equal(verifyLegacyCredentials(profile, 'legacy_ace', 'wrong-pass'), null);
  assert.equal(verifyLegacyCredentials(profile, 'nobody', 'oldpass123'), null);
  assert.equal(verifyLegacyCredentials(profile, '', 'oldpass123'), null);
  assert.equal(verifyLegacyCredentials(profile, 'legacy_ace', ''), null);
  assert.equal(verifyLegacyCredentials(null, 'legacy_ace', 'oldpass123'), null);
  // 旧版短密码（历史版本未限制 6 位）也能校验通过，由后端 claim 兼容升级
  const shortSalt = crypto.randomBytes(16).toString('hex');
  const shortProfile = { users: [{ id: 2, username: 'old111', passwordSalt: shortSalt, passwordHash: legacyPasswordHash('111', shortSalt) }] };
  assert.equal(verifyLegacyCredentials(shortProfile, 'old111', '111').username, 'old111');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-legacy-profile-'));
  try {
    assert.equal(readLegacyProfile(path.join(dir, 'missing.json')), null);
    const broken = path.join(dir, 'broken.json');
    fs.writeFileSync(broken, '{not-json', 'utf8');
    assert.throws(() => readLegacyProfile(broken), /旧版离线档案无法读取/);
    const valid = path.join(dir, 'profile.json');
    fs.writeFileSync(valid, JSON.stringify(profile), 'utf8');
    assert.equal(readLegacyProfile(valid).users[0].username, 'legacy_ace');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('导入载荷映射：按用户 id 关联用户名、不携带密码，未知用户的成绩/购买被丢弃', () => {
  const profile = makeLegacyProfile();
  profile.users.push({ id: 2, username: 'second_user', nickname: '二号', points: -5, createdAt: null });
  profile.records.push({ userId: 9, track: 'aurora', mode: 'sprint', totalMs: 1, bestLapMs: 1, laps: 1 });
  profile.purchases.push({ userId: 9, skinId: 'ship09', pricePaid: 1 });
  const payload = buildImportPayload(profile);
  assert.equal(payload.users.length, 2);
  assert.deepEqual(payload.users[0], { username: 'legacy_ace', nickname: '老车手', points: 65, createdAt: '2026-01-02T03:04:05.000Z' });
  assert.equal(payload.users[1].points, 0);
  assert.equal(payload.records.length, 1);
  assert.equal(payload.records[0].username, 'legacy_ace');
  assert.equal(payload.records[0].mode, 'sprint');
  assert.equal(payload.purchases.length, 1);
  assert.equal(payload.purchases[0].username, 'legacy_ace');
  assert.equal(payload.purchases[0].skinId, 'ship03');
  const text = JSON.stringify(payload);
  assert.ok(!text.includes('passwordHash') && !text.includes('passwordSalt') && !text.includes('oldpass123'), '导入载荷不得携带密码或哈希');
});

test('单人模式统一内嵌后端：旧档案导入→旧密码登录认领→管理端可见/改资料/封禁→游戏端立即生效', { skip: !hasRuntime, timeout: 240000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-local-backend-'));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-local-profile-'));
  const logs = [];
  const logger = { log: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) };
  let host = null;
  let srv = null;
  try {
    const profile = makeLegacyProfile();
    const profileFile = path.join(profileDir, 'offline-profile.json');
    fs.writeFileSync(profileFile, JSON.stringify(profile), 'utf8');
    const gameDir = makeGameDir(profileDir);

    // 指定独立端口段，避免与 console-host.test.mjs 并发运行时同时争用默认 18380 导致探测到对方的实例。
    const restPort = 43000 + (process.pid % 200) * 10;
    host = await startConsoleHost({ runtimeDir, dataDir, logger, restPort, gatewayPort: restPort + 500 });
    assert.equal(host.legacyToken.length, 64);

    // 1) 令牌校验：错误令牌导入被拒，正确令牌幂等导入（第二次全 0）
    await assert.rejects(() => importLegacyProfile(host.url, 'wrong-token', profile), /HTTP 403/);
    const first = await importLegacyProfile(host.url, host.legacyToken, readLegacyProfile(profileFile));
    assert.deepEqual(first, { ok: true, usersAdded: 1, recordsAdded: 1, skinsAdded: 1 });
    const again = await importLegacyProfile(host.url, host.legacyToken, profile);
    assert.deepEqual(again, { ok: true, usersAdded: 0, recordsAdded: 0, skinsAdded: 0 });

    // 2) 占位哈希账号直接登录 401（不是 500），错误令牌 claim 403
    const direct = await httpRequest(`${host.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'legacy_ace', password: 'oldpass123' }),
    });
    assert.equal(direct.statusCode, 401);
    await assert.rejects(() => claimLegacyAccount(host.url, 'wrong-token', 'legacy_ace', 'oldpass123'), /HTTP 403/);

    // 3) 起本地游戏服务（与桌面主进程同款：localBackend 提供器 + pairing 门面）
    const store = createStore({ file: path.join(profileDir, 'offline-store-unused.json') });
    const provider = () => (host.exited ? null : { url: host.url, token: host.legacyToken, legacyProfileFile: profileFile });
    const pairing = { issuePair: async (user) => ({ code: '4321', userId: user.id, username: user.username, expiresAt: Date.now() + 600000 }) };
    srv = await startGameServer({ gameDir, store, port: 0, appVersion: '0.6.0-test', pairing, localBackend: provider });

    const health = await fetch(`${srv.url}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.backend, 'embedded');
    assert.equal(health.backendReady, true);

    // 4) 旧密码首次登录：后端 401 → Node scrypt 校验通过 → claim 升级 BCrypt → 重试 200
    const loginRes = await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'legacy_ace', password: 'oldpass123' }),
    });
    assert.equal(loginRes.status, 200);
    const login = await loginRes.json();
    assert.ok(login.token && login.token.length > 20);
    assert.equal(login.user.username, 'legacy_ace');
    assert.equal(login.user.nickname, '老车手');
    assert.equal(login.user.points, 65);
    const token = login.token;
    const authHeaders = { Authorization: `Bearer ${token}` };

    // 再次登录直接走 BCrypt；旧档案密码错误仍 401；用户不存在 401
    const second = await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'legacy_ace', password: 'oldpass123' }),
    });
    assert.equal(second.status, 200);
    const wrong = await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'legacy_ace', password: 'not-my-pass' }),
    });
    assert.equal(wrong.status, 401);

    // 5) 成绩/皮肤/商店/配对：全部由内嵌后端提供，/api/pair 用后端身份签发
    const me = await fetch(`${srv.url}/api/auth/me`, { headers: authHeaders });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).username, 'legacy_ace');
    const board = await fetch(`${srv.url}/api/leaderboard?track=aurora&mode=sprint`).then((r) => r.json());
    assert.ok(Array.isArray(board));
    assert.ok(board.some((row) => row.username === 'legacy_ace' && Number(row.totalMs) === 94584), JSON.stringify(board));
    const shopRes = await fetch(`${srv.url}/api/shop`, { headers: authHeaders });
    assert.equal(shopRes.status, 200);
    const pairRes = await fetch(`${srv.url}/api/pair`, { method: 'POST', headers: authHeaders });
    assert.equal(pairRes.status, 200);
    const pair = await pairRes.json();
    assert.equal(pair.code, '4321');
    assert.equal(pair.username, 'legacy_ace');
    const pairAnon = await fetch(`${srv.url}/api/pair`, { method: 'POST' });
    assert.equal(pairAnon.status, 401);

    // 6) 主页注册的新用户直接进同一个库：管理端「用户管理」可见（这就是"主页注册管理端看不到"的修复点）
    const regRes = await fetch(`${srv.url}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'new_racer', password: 'racer123', nickname: '新注册车手' }),
    });
    assert.equal(regRes.status, 200);
    const reg = await regRes.json();
    assert.ok(reg.token);
    const regHeaders = { Authorization: `Bearer ${reg.token}` };
    const regMe = await fetch(`${srv.url}/api/auth/me`, { headers: regHeaders }).then((r) => r.json());
    const newId = regMe.id;
    assert.ok(Number.isInteger(newId) && newId > 0);

    const session = await adminLogin(host.url, 'admin', 'admin123');
    const adminHeaders = { Cookie: session.cookie, Accept: 'text/html' };
    const usersPage = await httpRequest(`${host.url}/admin/users?q=new_racer`, { headers: adminHeaders });
    assert.equal(usersPage.statusCode, 200);
    assert.match(usersPage.body, /new_racer/);
    const allUsers = await httpRequest(`${host.url}/admin/users`, { headers: adminHeaders });
    assert.match(allUsers.body, /legacy_ace/);
    assert.match(allUsers.body, /new_racer/);

    // 7) 管理端改昵称/积分 → 游戏端 /api/auth/me 立即生效
    const form = (obj) => new URLSearchParams(obj).toString();
    const edit = await httpRequest(`${host.url}/admin/users/${newId}/profile`, {
      method: 'POST', headers: { ...adminHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ nickname: '管理端改的昵称', shipId: 'overtone', soundVolume: '55', motionEnabled: 'true' }),
    });
    assert.equal(edit.statusCode, 302);
    const points = await httpRequest(`${host.url}/admin/users/${newId}/points`, {
      method: 'POST', headers: { ...adminHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ delta: '250' }),
    });
    assert.equal(points.statusCode, 302);
    const afterEdit = await fetch(`${srv.url}/api/auth/me`, { headers: regHeaders }).then((r) => r.json());
    assert.equal(afterEdit.nickname, '管理端改的昵称');
    assert.equal(afterEdit.points, 250);

    // 8) 管理端封禁 → 游戏端旧 token 立即 403；解封后恢复 200
    const ban = await httpRequest(`${host.url}/admin/users/${newId}/ban`, {
      method: 'POST', headers: { ...adminHeaders, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '',
    });
    assert.equal(ban.statusCode, 302);
    const banned = await fetch(`${srv.url}/api/auth/me`, { headers: regHeaders });
    assert.equal(banned.status, 403);
    const bannedLogin = await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'new_racer', password: 'racer123' }),
    });
    assert.ok([403, 401].includes(bannedLogin.status), `封禁后登录应被拒，实际 ${bannedLogin.status}`);
    const unban = await httpRequest(`${host.url}/admin/users/${newId}/ban`, {
      method: 'POST', headers: { ...adminHeaders, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '',
    });
    assert.equal(unban.statusCode, 302);
    const restored = await fetch(`${srv.url}/api/auth/me`, { headers: regHeaders });
    assert.equal(restored.status, 200);

    // 9) fetchBackendUser：无/错令牌返回 null，正确令牌返回用户对象
    assert.equal(await fetchBackendUser(host.url, ''), null);
    assert.equal(await fetchBackendUser(host.url, 'Bearer bogus.token.value'), null);
    const fetched = await fetchBackendUser(host.url, `Bearer ${token}`);
    assert.equal(fetched.username, 'legacy_ace');

    // 10) 内嵌后端退出后提供器返回 null：业务 API 给 503 而不是 500，静态页面仍可用
    await host.stop();
    const offlineHealth = await fetch(`${srv.url}/api/health`).then((r) => r.json());
    assert.equal(offlineHealth.backendReady, false);
    const unavailable = await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'legacy_ace', password: 'oldpass123' }),
    });
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).message, '内嵌后端尚未就绪，请稍后重试');
    const index = await fetch(`${srv.url}/`);
    assert.equal(index.status, 200);
  } finally {
    if (srv) await srv.close();
    if (host) { try { await host.stop(); } catch (e) { /* noop */ } }
    for (const dir of [dataDir, profileDir]) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch (e) { /* Windows 句柄延迟释放 */ }
    }
    assert.ok(logs.some((l) => l.includes('ready')), `console host log: ${logs.join('\n')}`);
  }
});
