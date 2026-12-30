'use strict';

// HexRush 独立离线版 · 本地静态资源 + 单机 REST 服务。
// 只监听 127.0.0.1 随机端口：既让浏览器同源策略、ES Module、fetch('./hexgl/data/arena-track.json')
// 与 iframe 全部按线上方式工作，又不需要用户安装 Java 或连接外网。
// 路由契约与后端 GameController / AchievementController / AuthController 对齐。
// v8.4：startGameServer 可接收 pairing 服务（pairing.cjs）；此时 /api/pair 签发真实配对码，
// 并在同一个本机 HTTP 服务上挂 /ws?role=player（只监听 127.0.0.1，不向局域网暴露 API）。
// 未传入 pairing 时保持旧行为：/api/pair 返回 501。
// v7.6：startGameServer 可接收 online 代理（online-proxy.cjs）；在线模式下 /api/* 白名单与 /ws
// 转发到 Java 后端（本机 HTTP 服务仍只监听 127.0.0.1），离线单机路径保持不变。
// v0.6.1：离线单人模式可接收 localBackend（内嵌 Java 后端，与管理员控制台同一个 H2 库），/api/* 全部转发到该后端；
// 旧版离线档案用户的首次登录由本模块用 scrypt 校验后调用后端 claim 升级密码并重试一次。

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { StoreError } = require('./offline-store.cjs');
const { isProxiedApiPath } = require('./online-proxy.cjs');
const { httpRequest, normalizeBaseUrl } = require('./console-host.cjs');
const { readLegacyProfile, verifyLegacyCredentials, claimLegacyAccount, fetchBackendUser } = require('./local-backend.cjs');

const MAX_BODY_BYTES = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.crt': 'application/x-x509-ca-cert',
};

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendText(res, status, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new StoreError(413, '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (e) => reject(e));
  });
}

function bearerToken(req) {
  const raw = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1].trim() : '';
}

function createApiHandler(store, { appVersion, pairing = null }) {
  return async function handleApi(req, res, url, pathname) {
    const method = (req.method || 'GET').toUpperCase();
    let body = {};
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      const raw = await readBody(req);
      if (raw && raw.trim()) {
        try {
          body = JSON.parse(raw);
        } catch (e) {
          throw new StoreError(400, '请求体不是合法 JSON');
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new StoreError(400, '请求体必须是 JSON 对象');
      }
    }
    const needUser = () => store.authenticate(bearerToken(req));

    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, mode: 'offline', version: appVersion, stats: store.stats() });
    }
    if (method === 'POST' && pathname === '/api/auth/register') {
      return sendJson(res, 200, store.register(body.username, body.password, body.nickname));
    }
    if (method === 'POST' && pathname === '/api/auth/login') {
      return sendJson(res, 200, store.login(body.username, body.password));
    }
    if (method === 'GET' && pathname === '/api/me') {
      const user = needUser();
      return sendJson(res, 200, { id: user.id, username: user.username, nickname: user.nickname, points: user.points });
    }
    if (method === 'GET' && pathname === '/api/leaderboard') {
      return sendJson(res, 200, store.leaderboard(
        url.searchParams.get('track'), url.searchParams.get('mode'), url.searchParams.get('limit')));
    }
    if (method === 'GET' && pathname === '/api/best') {
      const user = needUser();
      return sendJson(res, 200, store.best(user.id, url.searchParams.get('track'), url.searchParams.get('mode')));
    }
    if (method === 'GET' && pathname === '/api/me/records') {
      const user = needUser();
      const rows = store.myRecords(user.id, url.searchParams.get('track'), url.searchParams.get('mode'),
        url.searchParams.get('limit'));
      return sendJson(res, 200, rows);
    }
    if (method === 'POST' && pathname === '/api/scores') {
      const user = needUser();
      return sendJson(res, 200, store.submitScore(user.id, body));
    }
    if (method === 'GET' && pathname === '/api/achievements') {
      const user = needUser();
      return sendJson(res, 200, store.progress(user.id));
    }
    if (method === 'GET' && pathname === '/api/shop') {
      const user = needUser();
      return sendJson(res, 200, store.progress(user.id));
    }
    if (method === 'POST' && pathname === '/api/shop/unlock') {
      const user = needUser();
      const result = store.unlockSkin(user.id, body.skinId);
      return sendJson(res, 200, result);
    }
    if (method === 'POST' && pathname === '/api/pair') {
      const user = needUser();
      if (!pairing || typeof pairing.issuePair !== 'function') {
        throw new StoreError(501, '独立离线版仅支持单机竞速，不支持手机体感配对');
      }
      try {
        return sendJson(res, 200, await pairing.issuePair(user));
      } catch (e) {
        throw new StoreError(Number(e && e.status) || 503, (e && e.message) || '手机手柄服务暂不可用');
      }
    }
    if (pathname === '/api/pair') {
      throw new StoreError(405, '请使用 POST /api/pair');
    }
    throw new StoreError(404, `接口不存在: ${method} ${pathname}`);
  };
}

function sendBackendResponse(res, result) {
  const headers = {
    'Content-Type': (result.headers && result.headers['content-type']) || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  res.writeHead(result.statusCode || 502, headers);
  res.end(result.body || '');
}

/**
 * 离线单人模式 + 内嵌 Java 后端（v0.6.1）：游戏 API 统一转发到 127.0.0.1 的内嵌后端（H2 库），
 * 与管理员控制台"用户管理/成绩记录"是同一份数据。
 * - 登录：先转发后端；若 401 且旧版离线档案中该用户名/原密码校验通过，则调用 claim 升级密码后重试一次；
 * - 配对：/api/pair 仍由本机 pairing 服务签发（手机走内置 HTTPS 配对），用户身份从后端 /api/me 解析。
 */
function createLocalBackendApiHandler({ appVersion, pairing, localBackend }) {
  // localBackend 可以是固定描述对象，也可以是每次请求时求值的函数（内嵌后端崩溃重启后端口/令牌会变）。
  const resolveBackend = () => {
    const current = typeof localBackend === 'function' ? localBackend() : localBackend;
    if (!current || !current.url) throw new StoreError(503, '内嵌后端尚未就绪，请稍后重试');
    return {
      base: normalizeBaseUrl(current.url),
      token: current.token,
      legacyProfileFile: current.legacyProfileFile || '',
    };
  };
  return async function handleLocalBackendApi(req, res, url, pathname) {
    const method = (req.method || 'GET').toUpperCase();
    const auth = req.headers.authorization || '';
    const contentType = req.headers['content-type'] || 'application/json';
    const call = (targetPath, rawBody) => {
      const { base } = resolveBackend();
      return httpRequest(`${base}${targetPath}`, {
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': contentType,
          ...(auth ? { Authorization: auth } : {}),
        },
        body: rawBody || null,
        timeoutMs: 10000,
      });
    };

    if (method === 'GET' && pathname === '/api/health') {
      let backendReady = true;
      try { resolveBackend(); } catch (e) { backendReady = false; }
      return sendJson(res, 200, { ok: true, mode: 'offline', backend: 'embedded', backendReady, version: appVersion });
    }
    if (method === 'POST' && pathname === '/api/auth/login') {
      const raw = await readBody(req);
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch (e) { /* 非法 JSON 交给后端返回 400 */ }
      let result = await call(pathname + url.search, raw);
      if (result.statusCode === 401 && parsed && typeof parsed.username === 'string' && typeof parsed.password === 'string') {
        const backend = resolveBackend();
        let profile = null;
        try { profile = backend.legacyProfileFile ? readLegacyProfile(backend.legacyProfileFile) : null; } catch (e) { profile = null; }
        if (verifyLegacyCredentials(profile, parsed.username, parsed.password)) {
          await claimLegacyAccount(backend.base, backend.token, parsed.username, parsed.password);
          result = await call(pathname + url.search, raw);
        }
      }
      return sendBackendResponse(res, result);
    }
    if (method === 'POST' && pathname === '/api/pair') {
      let user;
      try {
        user = await fetchBackendUser(resolveBackend().base, auth);
      } catch (e) {
        if (e instanceof StoreError) throw e;
        throw new StoreError(502, (e && e.message) || '内嵌后端暂不可用');
      }
      if (!user) throw new StoreError(401, '请先登录');
      if (!pairing || typeof pairing.issuePair !== 'function') {
        throw new StoreError(501, '手机配对服务未启动');
      }
      try {
        return sendJson(res, 200, await pairing.issuePair(user));
      } catch (e) {
        throw new StoreError(Number(e && e.status) || 503, (e && e.message) || '手机手柄服务暂不可用');
      }
    }
    if (pathname === '/api/pair') throw new StoreError(405, '请使用 POST /api/pair');
    const raw = (method === 'POST' || method === 'PUT' || method === 'PATCH') ? await readBody(req) : null;
    const result = await call(pathname + url.search, raw);
    return sendBackendResponse(res, result);
  };
}

function contentTypeOf(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function serveStatic(req, res, gameDir, pathname) {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed');

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (e) {
    return sendText(res, 400, 'Bad Request');
  }
  if (decoded.includes('\0')) return sendText(res, 400, 'Bad Request');
  // posix 规范化后再拼到 gameDir，阻断 ../ 与多余分隔符；最终仍以 resolve 结果做前缀校验。
  let rel = path.posix.normalize(decoded).replace(/^\/+/, '');
  if (rel === '.' || rel === '') rel = 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const root = path.resolve(gameDir);
  const filePath = path.resolve(root, rel);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) return sendText(res, 403, 'Forbidden');

  let stat;
  try {
    stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      const indexPath = path.join(filePath, 'index.html');
      stat = fs.statSync(indexPath);
      return streamFile(req, res, indexPath, stat, '/index.html');
    }
  } catch (e) {
    return sendText(res, 404, 'Not Found');
  }
  return streamFile(req, res, filePath, stat, '/' + rel);
}

function streamFile(req, res, filePath, stat, servedPath) {
  const type = contentTypeOf(filePath);
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': servedPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  const range = req.headers.range;
  if (range && stat.size > 0) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (m && (m[1] !== '' || m[2] !== '')) {
      if (m[1] === '') {
        start = Math.max(0, stat.size - Number(m[2]));
      } else {
        start = Number(m[1]);
        if (m[2] !== '') end = Math.min(stat.size - 1, Number(m[2]));
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        return res.end();
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
  }
  headers['Content-Length'] = stat.size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if ((req.method || 'GET').toUpperCase() === 'HEAD' || stat.size === 0) return res.end();
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

/**
 * 启动本地服务。返回 Promise<{ url, port, host, close }>。
 * 离线模式（online 为空）：静态资源 + offline-store 单机 API；v8.4 起可注入 pairing 服务
 * （/api/pair 真实配对码 + 本机 /ws?role=player 玩家通道），未注入时 /api/pair 返回 501。
 * 在线模式（传入 online 代理）：/api/* 经代理转发到 Java 后端，/ws 升级走本地中继（不再挂 pairing 本机通道）。
 * @param {{ gameDir: string, store: object, host?: string, port?: number, appVersion?: string, pairing?: object|null, online?: object|null, runtime?: object }} options
 */
function startGameServer({ gameDir, store, host = '127.0.0.1', port = 0, appVersion = '0.1.0', pairing = null, online = null, localBackend = null, runtime = {} }) {
  if (!gameDir || !fs.existsSync(path.join(gameDir, 'index.html'))) {
    return Promise.reject(new Error(`游戏静态目录无效（缺少 index.html）：${gameDir}`));
  }
  const handleApi = createApiHandler(store, { appVersion, pairing });
  const localApi = !online && localBackend
    ? createLocalBackendApiHandler({ appVersion, pairing, localBackend })
    : null;
  const mode = online ? 'online' : 'offline';
  const runtimePayload = (req) => {
    const hostHeader = req.headers.host || `${host}:${actualPort}`;
    if (online) {
      return {
        mode: 'online',
        serverUrl: online.serverUrl,
        gatewayUrl: online.gatewayUrl,
        serverKey: online.serverKey,
        wsBase: `ws://${hostHeader}`,
        appVersion,
        onlineError: online.caError || null,
      };
    }
    return {
      mode: 'offline',
      serverUrl: null,
      gatewayUrl: null,
      serverKey: null,
      wsBase: null,
      appVersion,
      onlineError: runtime.onlineError || null,
    };
  };
  let actualPort = port;
  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://127.0.0.1');
    } catch (e) {
      return sendText(res, 400, 'Bad Request');
    }
    const pathname = url.pathname;
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const method = (req.method || 'GET').toUpperCase();
      if (method === 'GET' && pathname === '/api/desktop/runtime') {
        return sendJson(res, 200, runtimePayload(req));
      }
      if (online && method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          mode: 'online',
          version: appVersion,
          server: { url: online.serverUrl, gatewayUrl: online.gatewayUrl, caError: online.caError || null },
        });
      }
      if (online) {
        if (!isProxiedApiPath(pathname)) {
          const message = `接口不存在: ${method} ${pathname}`;
          return sendJson(res, 404, { message, error: message });
        }
        Promise.resolve()
          .then(() => online.proxyApi(req, res, url, pathname))
          .catch((err) => {
            if (res.headersSent) return res.destroy();
            console.error('[hexrush-online] API 内部错误:', err.message || err);
            return sendJson(res, 500, { message: '联机代理内部错误', error: '联机代理内部错误' });
          });
        return;
      }
      if (localApi) {
        Promise.resolve()
          .then(() => localApi(req, res, url, pathname))
          .catch((err) => {
            if (res.headersSent) return res.destroy();
            if (err instanceof StoreError) return sendJson(res, err.status, { message: err.message, error: err.message });
            console.error('[hexrush-local-backend] API 错误:', err && err.message ? err.message : err);
            return sendJson(res, 502, { message: '内嵌后端暂不可用，请稍后重试', error: '内嵌后端暂不可用' });
          });
        return;
      }
      Promise.resolve()
        .then(() => handleApi(req, res, url, pathname))
        .catch((err) => {
          if (res.headersSent) return res.destroy();
          if (err instanceof StoreError) return sendJson(res, err.status, { message: err.message, error: err.message });
          console.error('[hexrush-offline] API 内部错误:', err);
          return sendJson(res, 500, { message: '本地服务内部错误', error: '本地服务内部错误' });
        });
      return;
    }
    // v0.6.0 双端控制台外壳页：由桌面端本地服务托管，保证外壳页 origin 为 http://127.0.0.1（同站于内嵌管理后端，
    // 管理员会话 Cookie 才能在页面请求中发送）；真正的用户端/管理端页面由主进程用 WebContentsView 直接以顶层方式加载。
    if (pathname === '/__console.html') {
      const method = (req.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed');
      try {
        const consoleFile = path.join(__dirname, 'console.html');
        const consoleStat = fs.statSync(consoleFile);
        return streamFile(req, res, consoleFile, consoleStat, '/__console.html');
      } catch (e) {
        return sendText(res, 404, 'Not Found');
      }
    }
    try {
      serveStatic(req, res, gameDir, pathname);
    } catch (err) {
      console.error('[hexrush-offline] 静态资源错误:', err);
      if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
      else res.destroy();
    }
  });

  if (online) {
    server.on('upgrade', (req, socket, head) => {
      try {
        online.handleUpgrade(req, socket, head);
      } catch (err) {
        console.error('[hexrush-online] WebSocket 升级错误:', err.message || err);
        socket.destroy();
      }
    });
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      let detachGateway = null;
      // 在线模式的本机 /ws 由 online-proxy 中继到后端，离线单机才挂 pairing 的玩家通道。
      if (!online && pairing && typeof pairing.attachPlayerGateway === 'function') {
        detachGateway = pairing.attachPlayerGateway(server);
      }
      server.removeListener('error', reject);
      const addr = server.address();
      actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        server,
        host,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        mode,
        online,
        close: () => new Promise((done) => {
          if (typeof detachGateway === 'function') detachGateway();
          if (online) {
            try { online.close(); } catch (e) { /* noop */ }
          }
          server.close(() => done());
          if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        }),
      });
    });
  });
}

module.exports = { startGameServer, MIME, MAX_BODY_BYTES };
