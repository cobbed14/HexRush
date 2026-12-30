import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, '..');
const read = (p) => fs.readFileSync(p, 'utf8');

test('桌面端车手登录弹窗：管理员登录只在桌面桥接下出现，登录后才渲染用户端/管理端入口', () => {
  const ui = read(path.join(clientDir, 'src', 'ui', 'ui.js'));
  const css = read(path.join(clientDir, 'src', 'styles.css'));
  assert.match(ui, /const adminBridge = \(typeof window !== 'undefined' && window\.hexrushDesktop && window\.hexrushDesktop\.admin\) \|\| null;/);
  assert.match(ui, /adminBridge \? '<button class="auth-tab" id="tab-admin" type="button">管理员登录<\/button>' : ''/);
  assert.match(ui, /<div class="auth-admin-panel hr-hidden" id="admin-panel"><\/div>/);
  assert.match(ui, /if \(!logged\) \{[\s\S]*?adminPanel\.innerHTML = '';/);
  assert.match(ui, /Promise\.resolve\(adminBridge\.status\(\)\)/);
  assert.match(ui, /adminBridge\.onChanged\(\(status\) => showAdminPanel\(status \|\| \{ loggedIn: false \}\)\)/);
  assert.match(ui, /const res = await adminBridge\.login\(username, password\);/);
  assert.match(ui, /showAdminPanel\(\{ loggedIn: true, username: res\.username, role: res\.role \}\);/);
  const expectedPages = ['user-account', 'user-cashier', 'user-game', 'admin-users', 'admin-game-info', 'admin-records', 'admin-announcements', 'admin-password', 'ops-dashboard'];
  for (const id of expectedPages) assert.ok(ui.includes(`id: '${id}'`), `缺少页面入口 ${id}`);
  assert.match(css, /\.auth-tabs\.has-admin/);
  assert.match(css, /\.admin-link:hover/);
});
