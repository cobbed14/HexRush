import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const repoRoot = path.resolve(desktopDir, '..');
const read = (p) => fs.readFileSync(p, 'utf8');

test('v0.6.0 桌面端管理员登录：内嵌管理后端、会话 Cookie、WebContentsView 控制台接线齐全', () => {
  const main = read(path.join(desktopDir, 'main.cjs'));
  assert.match(main, /const \{ app, BrowserWindow, Menu, dialog, shell, session, ipcMain, WebContentsView \} = require\('electron'\)/);
  assert.match(main, /const \{ startConsoleHost, adminLogin, adminLogout, findConsolePage, CONSOLE_PAGES \} = require\('\.\/console-host\.cjs'\)/);
  assert.match(main, /const CONSOLE_SIDEBAR_WIDTH = 216;/);
  assert.match(main, /const CONSOLE_TOPBAR_HEIGHT = 54;/);
  assert.match(main, /async function ensureConsoleHost\(\)/);
  assert.match(main, /dataDir:\s*path\.join\(app\.getPath\('userData'\), 'admin-server'\)/);
  assert.match(main, /async function setConsoleCookie\(baseUrl, sid\)/);
  assert.match(main, /name: 'JSESSIONID'/);
  assert.match(main, /function ensureConsoleView\(\)/);
  assert.match(main, /new WebContentsView\(\{/);
  assert.match(main, /consoleWindow\.contentView\.addChildView\(consoleView\)/);
  assert.match(main, /function layoutConsoleView\(\)/);
  assert.match(main, /function navigateConsole\(pageId\)/);
  assert.match(main, /async function openConsoleWindow\(pageId\)/);
  assert.match(main, /async function adminLogoutFlow\(\)/);
  // 管理员登录只接受主窗口；控制台相关 IPC 只接受控制台外壳窗口。
  assert.match(main, /ipcMain\.handle\('hexrush:admin:login',\s*async \(event, username, password\) => \{[\s\S]*?if \(!fromMain\(event\)\) return \{ ok: false, message: '无效窗口' \};/);
  assert.match(main, /ipcMain\.handle\('hexrush:admin:login'[\s\S]*?ensureConsoleHost\(\)[\s\S]*?adminLogin\(host\.url, name, pass\)[\s\S]*?setConsoleCookie\(host\.url, result\.sid\)[\s\S]*?notifyAdminChanged\(\)/);
  assert.match(main, /ipcMain\.handle\('hexrush:console:open',[\s\S]*?if \(!adminSession\) return \{ ok: false, message: '请先登录管理员' \};/);
  assert.match(main, /ipcMain\.handle\('hexrush:console:config'[\s\S]*?if \(!fromConsole\(event\) \|\| !adminSession \|\| !consoleHost \|\| consoleHost\.exited\)/);
  assert.match(main, /const fromConsole = \(event\) => !!consoleWindow && !consoleWindow\.isDestroyed\(\) && event\.sender === consoleWindow\.webContents;/);
  assert.match(main, /consoleWindow\.webContents\.on\('will-navigate', \(event, url\) => \{[\s\S]*?!url\.startsWith\(gameServer\.url\)/);
  assert.match(main, /consoleView\.webContents\.on\('will-navigate', \(event, url\) => \{[\s\S]*?!url\.startsWith\(base\)/);
  assert.match(main, /consoleWindow\.loadURL\(`\$\{gameServer\.url\}\/__console\.html`\)/);
  // 退出时回收内嵌管理后端 Java 子进程。
  assert.match(main, /if \(consoleHost\) \{[\s\S]*?c\.stop\(\)\.catch/);

  const preload = read(path.join(desktopDir, 'preload.cjs'));
  assert.match(preload, /info\.admin = Object\.freeze\(\{/);
  assert.match(preload, /login: \(username, password\) => ipcRenderer\.invoke\('hexrush:admin:login'/);
  assert.match(preload, /status: \(\) => ipcRenderer\.invoke\('hexrush:admin:status'\)/);
  assert.match(preload, /logout: \(\) => ipcRenderer\.invoke\('hexrush:admin:logout'\)/);
  assert.match(preload, /openConsole: \(pageId\) => ipcRenderer\.invoke\('hexrush:console:open'/);
  assert.doesNotMatch(preload, /ipcRenderer\.(?:invoke|send)\(\s*[A-Za-z_$]/);

  const consolePreload = read(path.join(desktopDir, 'console-preload.cjs'));
  assert.match(consolePreload, /contextBridge\.exposeInMainWorld\('hexrushConsole', bridge\)/);
  assert.match(consolePreload, /ipcRenderer\.invoke\('hexrush:console:config'\)/);
  assert.match(consolePreload, /ipcRenderer\.invoke\('hexrush:console:navigate'/);
  assert.match(consolePreload, /ipcRenderer\.invoke\('hexrush:console:reload'\)/);
  assert.match(consolePreload, /ipcRenderer\.invoke\('hexrush:console:back'\)/);
  assert.match(consolePreload, /ipcRenderer\.invoke\('hexrush:console:back-to-game'\)/);
  assert.match(consolePreload, /ipcRenderer\.invoke\('hexrush:console:close'\)/);
  assert.match(consolePreload, /ipcRenderer\.invoke\('hexrush:admin:logout'\)/);
  assert.doesNotMatch(consolePreload, /require\('node:fs'\)|require\('node:child_process'\)|ipcRenderer\.(?:invoke|send)\(\s*[A-Za-z_$]/);

  const shell = read(path.join(desktopDir, 'console.html'));
  assert.match(shell, /--sidebar-w:\s*216px/);
  assert.match(shell, /--topbar-h:\s*54px/);
  assert.match(shell, /id="navHost"/);
  assert.match(shell, /window\.hexrushConsole/);
  assert.match(shell, /data-page/);
  assert.match(shell, /bridge\.navigate\(id\)/);
  assert.match(shell, /退出管理员登录/);
  assert.match(shell, /返回游戏/);
});

test('v0.6.0 本地服务与控制台外壳：/__console.html 只托管桌面端 console.html', () => {
  const server = read(path.join(desktopDir, 'server.cjs'));
  assert.match(server, /pathname === '\/__console\.html'/);
  assert.match(server, /const consoleFile = path\.join\(__dirname, 'console\.html'\);/);
  assert.match(server, /streamFile\(req, res, consoleFile, consoleStat, '\/__console\.html'\)/);
});

test('v0.6.0 打包配置：新增控制台文件进入 electron-builder files', () => {
  const yml = read(path.join(desktopDir, 'electron-builder.yml'));
  for (const entry of ['console-host.cjs', 'console-preload.cjs', 'console.html']) {
    assert.match(yml, new RegExp(`^\\s*- ${entry.replace('.', '\\.')}\\s*$`, 'm'), `${entry} 应包含在安装包内`);
  }
});

test('v0.6.0 车手登录弹窗：管理员登录 tab 与用户端/管理端入口只在管理员登录后渲染', () => {
  const ui = read(path.join(repoRoot, 'client', 'src', 'ui', 'ui.js'));
  assert.match(ui, /window\.hexrushDesktop && window\.hexrushDesktop\.admin/);
  assert.match(ui, /id="tab-admin" type="button">管理员登录<\/button>/);
  assert.match(ui, /class="auth-admin-panel hr-hidden" id="admin-panel"/);
  assert.match(ui, /adminBridge\.login\(username, password\)/);
  assert.match(ui, /adminBridge\.openConsole\(btn\.dataset\.adminPage\)/);
  assert.match(ui, /adminBridge\.logout\(\)/);
  // 用户端/管理端入口在 showAdminPanel 中才写入 DOM，初始面板 hr-hidden 且无按钮。
  const panelIdx = ui.indexOf("id=\"admin-panel\"");
  const renderIdx = ui.indexOf('const showAdminPanel = (status) => {');
  assert.ok(panelIdx > 0 && renderIdx > panelIdx);
  assert.match(ui, /adminPanel\.innerHTML = '';/);
  for (const pageId of ['user-account', 'user-cashier', 'user-game', 'admin-users', 'admin-game-info', 'admin-records', 'admin-announcements', 'admin-password', 'ops-dashboard']) {
    assert.match(ui, new RegExp(`id: '${pageId}'`), `缺少控制台入口 ${pageId}`);
  }
  for (const label of ['用户端', '管理端', '用户中心', '收银台', '游戏主页', '用户管理', '游戏信息', '成绩记录', '公告管理', '修改密码', '运营端']) {
    assert.ok(ui.includes(label), `缺少控制台标签 ${label}`);
  }
  const css = read(path.join(repoRoot, 'client', 'src', 'styles.css'));
  assert.match(css, /\.auth-tabs\.has-admin \{ grid-template-columns: repeat\(3, 1fr\); \}/);
  assert.match(css, /\.admin-links \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); gap: 8px; \}/);
});

test('v0.6.1 单人模式统一内嵌后端：主进程拉起后端并迁移旧档案、本地服务转发 /api、打包包含桥接模块', () => {
  const main = read(path.join(desktopDir, 'main.cjs'));
  assert.match(main, /const \{ readLegacyProfile, importLegacyProfile \} = require\('\.\/local-backend\.cjs'\)/);
  assert.match(main, /async function migrateLegacyProfile\(host\)/);
  assert.match(main, /async function ensureUnifiedBackend\(\)/);
  assert.match(main, /function localBackendProvider\(\)/);
  // 默认入口、显式离线入口、离线运行时与模式切换都必须先确保内嵌后端就绪，并把 localBackend 提供器传给本地服务。
  assert.match(main, /\/\/ 默认入口：离线运行时只作为本机档案\/单机手机手柄服务[\s\S]*?await ensureUnifiedBackend\(\);[\s\S]*?await ensurePairing\(true\);[\s\S]*?startLocalServer\(null, null, pairingFacade\(\), localBackendProvider\(\)\)/);
  assert.match(main, /async function ensureOfflineRuntime\(\)[\s\S]*?await ensureUnifiedBackend\(\);[\s\S]*?await ensurePairing\(true\);[\s\S]*?startLocalServer\(null, null, pairingFacade\(\), localBackendProvider\(\)\)/);
  assert.match(main, /const offline = !state\.proxy;\s*if \(offline\) await ensureUnifiedBackend\(\);\s*await ensurePairing\(offline\);\s*gameServer = await startLocalServer\(state\.proxy, state\.error, offline \? pairingFacade\(\) : null, offline \? localBackendProvider\(\) : null\);/);
  assert.match(main, /async function startLocalServer\(onlineProxy, onlineError, pairingFacade = null, localBackend = null\)/);
  assert.match(main, /localBackend: onlineProxy \? null : localBackend,/);
  // 内嵌后端异常退出：清理管理员会话并尝试自动重启（单人模式仍可用）。
  assert.match(main, /host\.child\.once\('exit', \(code, signal\) => \{[\s\S]*?if \(!quitting && runtime\.mode === 'offline'\)[\s\S]*?ensureUnifiedBackend\(\)\.catch/);
  assert.match(main, /app\.on\('before-quit', \(\) => \{\s*quitting = true;/);

  const server = read(path.join(desktopDir, 'server.cjs'));
  assert.match(server, /function createLocalBackendApiHandler\(\{ appVersion, pairing, localBackend \}\)/);
  assert.match(server, /const current = typeof localBackend === 'function' \? localBackend\(\) : localBackend;/);
  assert.match(server, /if \(!current \|\| !current\.url\) throw new StoreError\(503, '内嵌后端尚未就绪，请稍后重试'\);/);
  assert.match(server, /if \(result\.statusCode === 401 && parsed && typeof parsed\.username === 'string' && typeof parsed\.password === 'string'\)/);
  assert.match(server, /await claimLegacyAccount\(backend\.base, backend\.token, parsed\.username, parsed\.password\);\s*result = await call\(pathname \+ url\.search, raw\);/);
  assert.match(server, /user = await fetchBackendUser\(resolveBackend\(\)\.base, auth\)/);
  assert.match(server, /const localApi = !online && localBackend/);
  assert.match(server, /return sendJson\(res, 200, \{ ok: true, mode: 'offline', backend: 'embedded', backendReady, version: appVersion \}\);/);

  const bridge = read(path.join(desktopDir, 'local-backend.cjs'));
  assert.match(bridge, /scryptSync\(String\(password\), Buffer\.from\(saltHex, 'hex'\), 32\)/);
  assert.match(bridge, /timingSafeEqual/);
  assert.match(bridge, /\/api\/internal\/legacy\/import/);
  assert.match(bridge, /\/api\/internal\/legacy\/claim/);
  assert.match(bridge, /\/api\/auth\/me/);
  assert.doesNotMatch(bridge, /console\.(?:log|error|warn)\([^)]*token/, '迁移令牌不得写入日志');

  const host = read(path.join(desktopDir, 'console-host.cjs'));
  assert.match(host, /const legacyToken = crypto\.randomBytes\(32\)\.toString\('hex'\);/);
  assert.match(host, /SNOWRUSH_LEGACY_TOKEN: legacyToken,/);
  assert.match(host, /legacyToken,/);

  const yml = read(path.join(desktopDir, 'electron-builder.yml'));
  assert.match(yml, /^\s*- local-backend\.cjs\s*$/m, 'local-backend.cjs 应包含在安装包内');
  const backendYml = read(path.join(repoRoot, 'backend', 'src', 'main', 'resources', 'application.yml'));
  assert.match(backendYml, /local-import:[\s\S]{0,200}?token: \$\{SNOWRUSH_LEGACY_TOKEN:\}/);
  const controller = read(path.join(repoRoot, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'local', 'LocalImportController.java'));
  assert.match(controller, /MessageDigest\.isEqual/);
  assert.match(controller, /isLoopback\(request\.getRemoteAddr\(\)\)/);
});
