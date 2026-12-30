'use strict';

// HexRush 桌面版 · 内嵌管理员后端（v0.6.0 双端控制台）
//
// 用途：桌面端「车手登录」弹窗里的「管理员登录」需要一个本机 Java 后端来承载
// 用户端（用户中心 /account.html、收银台 /pay/cashier.html、游戏主页）与管理端
// （/admin/users、/admin/game-info、/admin/records、/admin/announcements、
// /admin/password、运营端 /ops）页面。
//
// 设计要点：
// 1. 复用安装包内自带的精简 JRE 与 snowrush-backend jar（与局域网主机同一套 runtime），
//    以纯 HTTP 仅监听 127.0.0.1 的独立端口启动，不向局域网暴露管理端；
// 2. 数据落 userData/admin-server/db（H2 文件库，MODE=MySQL），重开 App 后账号、配置与订单仍在；
// 3. adminLogin() 用 Node http 向真实后端 POST /admin/login，校验 302 + JSESSIONID，
//    并再用会话 Cookie 请求一次受保护页面确认登录真的生效（失败登录返回 401）。
// 4. 返回 { url, port, gatewayPort, stop, exited, probeOnce } 供主进程管理生命周期。
//
// 独立进程，不依赖 Electron API，便于用 node:test 直接做真实后端集成测试。

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { runtimeArtifacts } = require('./lan-host.cjs');

const DEFAULT_CONSOLE_PORT = 18380;
const DEFAULT_CONSOLE_GATEWAY_PORT = 19380;
const CONSOLE_PORT_SCAN = 20;
const READY_TIMEOUT_MS = 45000;
const MAX_RESPONSE_BYTES = 256 * 1024;

/** 双端控制台页面清单：用户端在前、管理端在后；path 为后端同源路径。 */
const CONSOLE_PAGES = Object.freeze([
  { id: 'user-account', group: 'user', label: '用户中心', path: '/account.html' },
  { id: 'user-cashier', group: 'user', label: '收银台', path: '/pay/cashier.html' },
  { id: 'user-game', group: 'user', label: '游戏主页', path: '/' },
  { id: 'admin-users', group: 'admin', label: '用户管理', path: '/admin/users' },
  { id: 'admin-game-info', group: 'admin', label: '游戏信息', path: '/admin/game-info' },
  { id: 'admin-records', group: 'admin', label: '成绩记录', path: '/admin/records' },
  { id: 'admin-announcements', group: 'admin', label: '公告管理', path: '/admin/announcements' },
  { id: 'admin-password', group: 'admin', label: '修改密码', path: '/admin/password' },
  { id: 'ops-dashboard', group: 'admin', label: '运营端', path: '/ops' },
]);

function findConsolePage(id) {
  const key = String(id || '').trim();
  return CONSOLE_PAGES.find((p) => p.id === key) || null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.listen({ port, host, exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

/** 为控制台后端选择同时空闲的 REST / 网关端口（默认 18380 / 19380 起整体顺延）。 */
async function chooseConsolePorts({ rest = DEFAULT_CONSOLE_PORT, gateway = DEFAULT_CONSOLE_GATEWAY_PORT, scan = CONSOLE_PORT_SCAN, host = '127.0.0.1' } = {}) {
  for (let offset = 0; offset <= scan; offset += 1) {
    const candidate = { rest: rest + offset, gateway: gateway + offset };
    if (candidate.rest > 65535 || candidate.gateway > 65535) break;
    if (!(await isPortFree(candidate.rest, host))) continue;
    if (!(await isPortFree(candidate.gateway, host))) continue;
    return candidate;
  }
  throw new Error(`未找到可用的管理后端端口（${rest} / ${gateway} 起均被占用）`);
}

function readOrCreateSecret(file) {
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch (e) { /* 首次启动 */ }
  const secret = crypto.randomBytes(48).toString('base64url');
  fs.writeFileSync(file, secret, { encoding: 'utf8', mode: 0o600 });
  return secret;
}

function normalizeBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (e) {
    throw new Error('管理后端地址格式不正确');
  }
  if (parsed.protocol !== 'http:') throw new Error('管理后端必须使用本机 HTTP 地址');
  if (parsed.hostname !== '127.0.0.1') throw new Error('管理后端只允许访问 127.0.0.1');
  if (parsed.pathname && parsed.pathname !== '/') throw new Error('管理后端地址不应包含路径');
  return raw;
}

/**
 * 最小 HTTP 请求工具：不自动跟随 302，便于读取 Set-Cookie 与 Location。
 * @returns {Promise<{statusCode:number, headers:import('node:http').IncomingHttpHeaders, body:string}>}
 */
function httpRequest(urlString, { method = 'GET', headers = {}, body = null, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(urlString);
    } catch (e) {
      return reject(new Error('请求地址格式不正确'));
    }
    const payload = body === null || body === undefined ? null : Buffer.from(String(body), 'utf8');
    const reqHeaders = { ...headers };
    if (payload) reqHeaders['Content-Length'] = String(payload.length);
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method,
      headers: reqHeaders,
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total <= MAX_RESPONSE_BYTES) chunks.push(chunk);
      });
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => {
      try { req.destroy(new Error('请求超时')); } catch (e) { /* noop */ }
    });
    req.on('error', (err) => reject(new Error(`无法连接管理后端：${err.message || err}`)));
    if (payload) req.write(payload);
    req.end();
  });
}

function extractSessionId(setCookie) {
  const list = Array.isArray(setCookie) ? setCookie : (setCookie ? [String(setCookie)] : []);
  for (const line of list) {
    const m = /(?:^|[,\s])JSESSIONID=([^;,\s]+)/.exec(String(line));
    if (m) return m[1];
  }
  return '';
}

/**
 * 用真实管理员账号登录内嵌后端。
 * 后端 AdminController.login 成功返回 302（Location=/admin/users 或 /ops）+ Set-Cookie JSESSIONID；
 * 失败抛 ApiException(401)，由 AdminSessionAdvice 写成 401 JSON。
 * 这里再用会话 Cookie 请求一次受保护页面，确认登录确实生效。
 *
 * @returns {Promise<{ok:true, username:string, role:'ADMIN'|'OPS', sid:string, cookie:string, home:string}>}
 */
async function adminLogin(baseUrl, username, password, { timeoutMs = 8000 } = {}) {
  const base = normalizeBaseUrl(baseUrl);
  const name = String(username || '').trim();
  const pass = String(password || '');
  if (!name || !pass) throw new Error('请输入管理员账号和密码');
  const form = new URLSearchParams({ username: name, password: pass }).toString();
  const res = await httpRequest(`${base}/admin/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'text/html,application/xhtml+xml',
    },
    body: form,
    timeoutMs,
  });
  if (res.statusCode !== 302 && res.statusCode !== 303) {
    let message = '';
    try {
      const json = JSON.parse(res.body);
      if (json && json.message) message = String(json.message);
    } catch (e) { /* 非 JSON 响应 */ }
    if (res.statusCode === 401) throw new Error(message || '管理员账号或密码错误');
    if (res.statusCode === 403) throw new Error(message || '当前来源不被管理端接受');
    throw new Error(message || `管理员登录失败（HTTP ${res.statusCode}）`);
  }
  const sid = extractSessionId(res.headers['set-cookie']);
  if (!sid) throw new Error('管理端未返回会话 Cookie，无法进入控制台');
  let location = String(res.headers.location || '');
  // Tomcat 可能返回绝对地址（http://127.0.0.1:port/ops）：只取路径判断角色。
  if (/^https?:\/\//i.test(location)) {
    try { location = new URL(location).pathname; } catch (e) { /* 保留原值 */ }
  }
  const role = location.startsWith('/ops') ? 'OPS' : 'ADMIN';
  const home = role === 'OPS' ? '/ops' : '/admin/users';
  const verify = await httpRequest(`${base}${home}`, {
    method: 'GET',
    headers: { Cookie: `JSESSIONID=${sid}`, Accept: 'text/html,application/xhtml+xml' },
    timeoutMs,
  });
  if (verify.statusCode !== 200) {
    throw new Error('管理员会话校验失败，请确认账号角色与后端状态');
  }
  return { ok: true, username: name, role, sid, cookie: `JSESSIONID=${sid}`, home };
}

/** 退出登录：尽力通知后端注销会话（清理失败不影响本地清理）。 */
async function adminLogout(baseUrl, sid, { timeoutMs = 3000 } = {}) {
  try {
    const base = normalizeBaseUrl(baseUrl);
    if (!sid) return false;
    const res = await httpRequest(`${base}/admin/logout`, {
      method: 'GET',
      headers: { Cookie: `JSESSIONID=${sid}`, Accept: 'text/html' },
      timeoutMs,
    });
    return res.statusCode === 302 || res.statusCode === 200;
  } catch (e) {
    return false;
  }
}

/**
 * 启动内嵌管理员后端（纯 HTTP，仅 127.0.0.1）。
 *
 * @param {{
 *   runtimeDir: string, dataDir: string, restPort?: number, gatewayPort?: number,
 *   portScan?: number, heapMb?: number, readyTimeoutMs?: number,
 *   logger?: Pick<Console,'log'|'warn'|'error'>,
 *   onExit?: (info: { code: number|null, signal: string|null }) => void
 * }} options
 */
async function startConsoleHost(options = {}) {
  const { runtimeDir, dataDir } = options;
  if (!runtimeDir || !dataDir) throw new Error('startConsoleHost 需要 runtimeDir 与 dataDir');
  const logger = options.logger || console;
  const { java, jar } = runtimeArtifacts(runtimeDir);

  fs.mkdirSync(dataDir, { recursive: true });
  const dbDir = path.join(dataDir, 'db');
  fs.mkdirSync(dbDir, { recursive: true });

  const ports = await chooseConsolePorts({
    rest: options.restPort || DEFAULT_CONSOLE_PORT,
    gateway: options.gatewayPort || DEFAULT_CONSOLE_GATEWAY_PORT,
    scan: Number.isInteger(options.portScan) ? options.portScan : CONSOLE_PORT_SCAN,
  });
  const jwtSecret = readOrCreateSecret(path.join(dataDir, 'jwt.secret'));
  // 本次启动随机的本机迁移令牌：只交给桌面主进程，供旧版离线档案导入/认领接口使用（不落盘、不打日志）。
  const legacyToken = crypto.randomBytes(32).toString('hex');
  const dbPath = path.join(dbDir, 'snowrush').replace(/\\/g, '/');
  const logFile = path.join(dataDir, 'console-host.log');
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 8 * 1024 * 1024) fs.rmSync(logFile, { force: true });
  } catch (e) { /* 日志清理失败不阻塞 */ }
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });
  const tail = [];
  function remember(chunk) {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line.trim()) continue;
      tail.push(line);
      if (tail.length > 24) tail.shift();
    }
  }

  const env = {
    ...process.env,
    SERVER_PORT: String(ports.rest),
    SSL_ENABLED: 'false',
    GATEWAY_PORT: String(ports.gateway),
    GATEWAY_SSL_ENABLED: 'false',
    LAN_SETUP_PORT: '0',
    LAN_HTTP_PORT: '0',
    LAN_WS_PORT: '0',
    SESSION_COOKIE_SECURE: 'false',
    JWT_SECRET: jwtSecret,
    SNOWRUSH_LEGACY_TOKEN: legacyToken,
    DB_URL: `jdbc:h2:file:${dbPath};MODE=MySQL;DB_CLOSE_DELAY=-1;WRITE_DELAY=0`,
    DB_USER: 'sa',
    DB_PASSWORD: '',
    DB_DRIVER: 'org.h2.Driver',
  };
  const args = [
    '-Xms64m', `-Xmx${Math.max(128, Number(options.heapMb) || 320)}m`,
    '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8',
    '-jar', jar,
    '--spring.profiles.active=h2',
    '--server.address=127.0.0.1',
    `--server.port=${ports.rest}`,
    '--server.ssl.enabled=false',
    `--snowrush.gateway.port=${ports.gateway}`,
    '--snowrush.gateway.ssl-enabled=false',
    '--snowrush.onboarding.port=0',
    '--spring.main.banner-mode=off',
  ];

  const child = spawn(java, args, { cwd: dataDir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let exited = false;
  let exitInfo = null;
  let stopping = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      exitInfo = { code, signal };
      if (!stopping) {
        try { logger.error(`[hexrush-console-host] 内嵌管理后端提前退出 code=${code} signal=${signal}`); } catch (e) { /* noop */ }
        if (typeof options.onExit === 'function') { try { options.onExit(exitInfo); } catch (e) { /* noop */ } }
      }
      resolve(exitInfo);
    });
  });
  const onData = (chunk) => { logStream.write(chunk); remember(chunk); };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  let spawnError = null;
  child.once('error', (err) => { spawnError = err; });

  const info = {
    url: `http://127.0.0.1:${ports.rest}`,
    port: ports.rest,
    gatewayPort: ports.gateway,
    pid: child.pid,
    dataDir,
    logFile,
    legacyToken,
  };

  let stopPromise = null;
  async function stop() {
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      stopping = true;
      if (!exited) {
        try { child.kill(); } catch (e) { /* noop */ }
        await Promise.race([exitPromise, sleep(4000)]);
        if (!exited && child.pid) {
          try {
            if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
            else child.kill('SIGKILL');
          } catch (e) { /* noop */ }
          await Promise.race([exitPromise, sleep(1500)]);
        }
      }
      await new Promise((resolve) => { try { logStream.end(resolve); } catch (e) { resolve(); } });
    })();
    return stopPromise;
  }

  // 轮询公开只读接口 /api/game/info，直到 Spring Boot + Netty 网关就绪。
  async function probeOnce(timeoutMs = 900) {
    try {
      const res = await httpRequest(`${info.url}/api/game/info`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        timeoutMs,
      });
      if (res.statusCode !== 200) return false;
      try {
        const json = JSON.parse(res.body);
        return !!(json && typeof json === 'object');
      } catch (e) {
        return false;
      }
    } catch (e) {
      return false;
    }
  }

  const deadline = Date.now() + (Number(options.readyTimeoutMs) > 0 ? Number(options.readyTimeoutMs) : READY_TIMEOUT_MS);
  let ready = false;
  while (Date.now() < deadline) {
    if (spawnError) break;
    if (exited) break;
    if (await probeOnce()) { ready = true; break; }
    await sleep(220);
  }
  if (!ready) {
    await stop();
    let logTail = tail.slice(-12).join('\n');
    try {
      logTail = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean).slice(-12).join('\n');
    } catch (e) { /* 使用内存尾部 */ }
    const reason = spawnError ? `无法启动内置 Java：${spawnError.message}` : (exited ? `内置管理后端已退出（code=${exitInfo && exitInfo.code}）` : '内置管理后端启动超时');
    const err = new Error(`${reason}${logTail ? `\n${logTail}` : ''}`);
    err.code = 'CONSOLE_HOST_START_FAILED';
    err.logFile = logFile;
    throw err;
  }

  try { logger.log(`[hexrush-console-host] ready ${info.url} gateway=:${info.gatewayPort} pid=${child.pid}`); } catch (e) { /* noop */ }
  return { ...info, child, probeOnce, stop, get exited() { return exited; } };
}

module.exports = {
  startConsoleHost,
  adminLogin,
  adminLogout,
  chooseConsolePorts,
  httpRequest,
  extractSessionId,
  normalizeBaseUrl,
  findConsolePage,
  CONSOLE_PAGES,
  DEFAULT_CONSOLE_PORT,
  DEFAULT_CONSOLE_GATEWAY_PORT,
  CONSOLE_PORT_SCAN,
};
