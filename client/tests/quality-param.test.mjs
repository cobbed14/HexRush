// 画质参数解析回归：无 ?quality= 的网页在线端不能被 Number(null)=0 误判为 0 档低画质（半分辨率模糊）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!globalThis.location) {
  globalThis.location = { protocol: 'http:', host: '127.0.0.1:17861', hostname: '127.0.0.1', origin: 'http://127.0.0.1:17861', search: '' };
}

const { parseQualityParam, CONFIG } = await import('../src/config.js');

test('parseQualityParam：缺省/空串/非法值回退默认高画质，显式 0..3 原样生效', () => {
  assert.equal(CONFIG.engine.quality, 2);
  assert.equal(parseQualityParam(''), 2, '无查询串');
  assert.equal(parseQualityParam(null), 2);
  assert.equal(parseQualityParam('?track=aurora'), 2, '只有 track 参数时不能用 Number(null)=0');
  assert.equal(parseQualityParam('?quality='), 2, '空值回退默认');
  assert.equal(parseQualityParam('?quality=abc'), 2);
  assert.equal(parseQualityParam('?quality=-1'), 2);
  assert.equal(parseQualityParam('?quality=9'), 2);
  assert.equal(parseQualityParam('?quality=2.5'), 2);
  assert.equal(parseQualityParam('?quality=0'), 0);
  assert.equal(parseQualityParam('?quality=1'), 1);
  assert.equal(parseQualityParam('?quality=2'), 2);
  assert.equal(parseQualityParam('?quality=3'), 3);
  assert.equal(parseQualityParam('?quality=0', 3), 0, '显式 0 档仍应保留');
});

test('单人入口与联机大厅入口均不再直接 Number(get("quality")) 解析', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const clientDir = path.resolve(here, '..');
  const main = fs.readFileSync(path.join(clientDir, 'src/main.js'), 'utf8');
  const arena = fs.readFileSync(path.join(clientDir, 'public/arena/js/app.js'), 'utf8');
  const buggy = /Number\(new URLSearchParams\(location\.search\)\.get\('quality'\)\)/;
  assert.ok(main.includes('parseQualityParam(location.search'), '单人入口应调用 parseQualityParam');
  assert.ok(!buggy.test(main), '单人入口不应保留 Number(null)=0 解析');
  assert.ok(!buggy.test(arena), '联机大厅入口不应保留 Number(null)=0 解析');
  assert.ok(arena.includes("rawQuality === null || rawQuality.trim() === '' ? NaN : Number(rawQuality)"));
});
