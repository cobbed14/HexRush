import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { runtimeArtifacts } from '../lan-host.cjs';
import {
  startConsoleHost, adminLogin, adminLogout, chooseConsolePorts, httpRequest,
  findConsolePage, CONSOLE_PAGES, DEFAULT_CONSOLE_PORT, DEFAULT_CONSOLE_GATEWAY_PORT,
} from '../console-host.cjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const runtimeDir = path.resolve(here, '..', 'runtime');
const hasRuntime = (() => { try { runtimeArtifacts(runtimeDir); return true; } catch (e) { return false; } })();

test('双端控制台页面清单：用户端/管理端分组完整、ID 唯一且只含固定后端路径', () => {
  const ids = CONSOLE_PAGES.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(CONSOLE_PAGES.filter((p) => p.group === 'user').length, 3);
  assert.equal(CONSOLE_PAGES.filter((p) => p.group === 'admin').length, 6);
  for (const p of CONSOLE_PAGES) {
    assert.ok(p.label && p.label.length <= 8);
    assert.ok(p.path.startsWith('/') && !p.path.includes('://') && !p.path.includes('..'));
  }
  assert.equal(findConsolePage('admin-users').path, '/admin/users');
  assert.equal(findConsolePage('user-account').path, '/account.html');
  assert.equal(findConsolePage('ops-dashboard').path, '/ops');
  assert.equal(findConsolePage('../../etc/passwd'), null);
});

test('内嵌管理后端端口选择器：避开被占用端口并整体顺延', async () => {
  const blocker = net.createServer();
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen({ host: '127.0.0.1', port: 0, exclusive: true }, resolve);
  });
  const busy = blocker.address().port;
  try {
    const chosen = await chooseConsolePorts({ rest: busy, gateway: busy + 100, scan: 5 });
    assert.ok(chosen.rest >= busy + 1 && chosen.rest <= busy + 5, `rest=${chosen.rest}`);
    assert.equal(chosen.gateway - chosen.rest, 100);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('内嵌管理后端：精简 JRE 拉起 Spring Boot，管理员登录/错误密码/会话页/Cookie 注销全链路', { skip: !hasRuntime, timeout: 120000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-console-host-test-'));
  const logs = [];
  const logger = { log: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) };
  let host = null;
  try {
    host = await startConsoleHost({ runtimeDir, dataDir, logger });
    assert.equal(host.url, `http://127.0.0.1:${host.port}`);
    assert.ok(host.port >= DEFAULT_CONSOLE_PORT && host.port <= DEFAULT_CONSOLE_PORT + 20, `管理后端端口 ${host.port}`);
    assert.equal(host.gatewayPort - host.port, DEFAULT_CONSOLE_GATEWAY_PORT - DEFAULT_CONSOLE_PORT);
    assert.equal(host.pid > 0, true);
    assert.equal(await host.probeOnce(), true);

    // 1) 公开只读接口可用，管理端页面未登录必须 302 跳转登录页（X-Frame-Options: DENY 供桌面端用 WebContentsView 顶层加载）。
    const info = await httpRequest(`${host.url}/api/game/info`, { headers: { Accept: 'application/json' } });
    assert.equal(info.statusCode, 200);
    assert.ok(JSON.parse(info.body).gameTitle);
    const anon = await httpRequest(`${host.url}/admin/users`, { headers: { Accept: 'text/html' } });
    assert.equal(anon.statusCode, 302);
    assert.match(String(anon.headers.location || ''), /\/admin\/login$/);
    assert.equal(String(anon.headers['x-frame-options'] || '').toUpperCase(), 'DENY');

    // 2) 错误密码：后端 401 JSON，adminLogin 抛出可读错误，不返回会话。
    await assert.rejects(() => adminLogin(host.url, 'admin', 'definitely-wrong-pass'), /管理员账号或密码错误/);
    await assert.rejects(() => adminLogin(host.url, 'admin', ''), /请输入管理员账号和密码/);
    await assert.rejects(() => adminLogin('http://192.168.1.5:18380', 'admin', 'admin123'), /只允许访问 127\.0\.0\.1/);

    // 3) 正确密码：302 + JSESSIONID，再用会话 Cookie 请求受保护页面确认登录生效。
    const session = await adminLogin(host.url, 'admin', 'admin123');
    assert.equal(session.ok, true);
    assert.equal(session.username, 'admin');
    assert.equal(session.role, 'ADMIN');
    assert.ok(session.sid.length >= 8);
    assert.equal(session.cookie, `JSESSIONID=${session.sid}`);
    assert.equal(session.home, '/admin/users');
    const authHeaders = { Cookie: session.cookie, Accept: 'text/html' };
    const users = await httpRequest(`${host.url}/admin/users`, { headers: authHeaders });
    assert.equal(users.statusCode, 200);
    assert.match(users.body, /用户管理|用户列表|admin/);
    for (const pagePath of ['/admin/game-info', '/admin/records', '/admin/announcements', '/admin/password', '/ops', '/account.html', '/pay/cashier.html']) {
      const page = await httpRequest(`${host.url}${pagePath}`, { headers: authHeaders });
      assert.equal(page.statusCode, 200, `${pagePath} 应可用管理员会话打开，实际 ${page.statusCode}`);
    }

    // 4) 登录页表单 POST 不带 Origin/Sec-Fetch-Site：本机跨端口访问并非异站来源，后端应放行。
    const loginPage = await httpRequest(`${host.url}/admin/login`, { headers: { Accept: 'text/html' } });
    assert.equal(loginPage.statusCode, 200);

    // 5) 注销后旧会话失效，必须重新登录。
    assert.equal(await adminLogout(host.url, session.sid), true);
    const afterLogout = await httpRequest(`${host.url}/admin/users`, { headers: authHeaders });
    assert.equal(afterLogout.statusCode, 302);

    // 6) H2 数据与 JWT 密钥落盘在独立目录（userData/admin-server），与离线单机档案、局域网主机数据分开。
    assert.equal(fs.existsSync(path.join(dataDir, 'db', 'snowrush.mv.db')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'jwt.secret')), true);
  } finally {
    if (host) await host.stop();
    if (host) assert.equal(host.exited, true, 'stop() 必须回收内嵌管理后端 Java 子进程');
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 }); } catch (e) { /* Windows 文件句柄延迟释放 */ }
    assert.ok(logs.some((l) => l.includes('ready')), `console host log: ${logs.join('\n')}`);
  }
});
