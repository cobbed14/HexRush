// v11 ENDLESS HORIZON 无尽长空：耐力地图的数据、几何、护甲强化与运行时接线回归。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const hexgl = path.join(ROOT, 'client', 'public', 'hexgl');
const dataDir = path.join(hexgl, 'data');
const readText = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const readJson = (...parts) => JSON.parse(readText(...parts));

function loadPacks() {
  const sandbox = { window: {} };
  vm.runInNewContext(readText(dataDir, 'track-packs.js'), sandbox, { filename: 'track-packs.js' });
  return JSON.parse(JSON.stringify(sandbox.window.HEXRUSH_TRACK_PACKS));
}

const packs = loadPacks();
const p = packs.endless;
const manifest = readJson(ROOT, 'design', 'exports', 'track-endless.json');
const arena = readJson(dataDir, 'arena-tracks.json');
const index = readJson(dataDir, 'tracks-index.json');
const CORE = ['aurora', 'magma', 'neon', 'cryo', 'solar'];

test('v11 无尽长空：第六张地图为超长耐力环道，明显长于五条核心赛道且不在弯道里刁难车手', () => {
  assert.ok(p && p.id === 'endless');
  assert.equal(p.order, 6);
  assert.equal(p.name, 'ENDLESS HORIZON');
  assert.equal(p.nameZh, '无尽长空');
  assert.equal(p.shape, 'serpentine');
  assert.equal(p.theme.pattern, 'horizon');
  assert.equal(p.theme.backdrop, 'horizon');
  assert.equal(p.checkpoints.length, 3);
  assert.deepEqual(arena.order, [...CORE, 'endless']);
  assert.deepEqual(index.order, [...CORE, 'endless']);
  assert.equal(arena.tracks.endless.trackId, 'endless');

  const n = p.route.length - 1;
  assert.ok(n >= 4300, `route samples=${n}`);
  assert.ok(p.lapLength > 131_000, `lapLength=${p.lapLength}`);
  assert.ok(p.lapEstimateSec > 360, `lapEstimateSec=${p.lapEstimateSec}`);
  // 耐力是一圈就足够“怀疑人生”的距离，而不是把旧图简单拉宽。
  for (const id of CORE) {
    assert.ok(p.lapLength > packs[id].lapLength * 4, `endless ${p.lapLength} vs ${id} ${packs[id].lapLength}`);
    assert.ok(p.lapEstimateSec > packs[id].lapEstimateSec * 3, `endless estimate vs ${id}`);
  }

  // 重建每一站曲率半径：没有急折，最紧的回头弯也超过既有随机赛道最小半径的三倍。
  const pts = p.route.slice(0, -1);
  const radii = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const t1 = [b[0] - a[0], b[1] - a[1]], t2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...t1), l2 = Math.hypot(...t2);
    const cos = Math.max(-1, Math.min(1, (t1[0] * t2[0] + t1[1] * t2[1]) / (l1 * l2)));
    radii.push(1 / (Math.acos(cos) / ((l1 + l2) * 0.5)));
  }
  const minR = Math.min(...radii);
  const maxLegacyR = Math.max(...CORE.map((id) => manifestMinRadius(id)));
  assert.ok(minR > 480, `min turning radius ${minR}`);
  assert.ok(minR > maxLegacyR * 2, `endless minR ${minR} should be over 2x previous tightest bound ${maxLegacyR}`);
  assert.ok(radii.filter((r) => r >= 1000).length / n > 0.72, 'most stations belong to very gentle sweeps or straights');
  assert.ok(radii.filter((r) => r < 200).length === 0, 'no acute bend under 200u radius');
  assert.ok(Math.abs(manifest.minRadius - minR) < 1.0, `rounded public route radius ${minR.toFixed(1)} vs bake ${manifest.minRadius}`);
  assert.ok(manifest.minSelfClearance > 2 * p.halfWidth + 300, 'huge clearance between adjacent starway legs');
  assert.ok(p.elevation.range >= 800 && p.elevation.maxGrade <= 0.16, 'sweeping elevation with controlled grade');
  for (const [x, z] of p.route) {
    assert.ok(Math.abs(x) + p.halfWidth < 6000 && Math.abs(z) + p.halfWidth < 6000, 'route stays on enlarged world deck');
  }
});

function manifestMinRadius(id) {
  return readJson(ROOT, 'design', 'exports', `track-${id}.json`).minRadius;
}

test('v11 无尽长空：12 座 MAGLEAP 飞跃、24 条星流加速带，足够长的路也有足够多的加速与腾空点', () => {
  assert.equal(p.jumpPattern, 'v8_bulwark');
  assert.equal(p.obstaclePattern, 'v8_bulwark');
  assert.equal(p.jumps.ramps.length, 12);
  assert.equal(p.barriers.length, 12);
  assert.equal(p.dividers.length, 0);
  assert.equal(p.arrows.length, 90);
  assert.equal(p.arrows.filter((a) => a.kind === 'jump').length, 12);
  assert.ok(p.arrows.filter((a) => a.kind === 'left').length >= 2);
  assert.ok(p.arrows.filter((a) => a.kind === 'right').length >= 2);
  assert.ok(p.arrows.filter((a) => a.kind === 'straight').length >= 8);
  const names = new Set();
  for (const r of p.jumps.ramps) {
    assert.ok(!names.has(r.name)); names.add(r.name);
    assert.equal(r.length, 74);
    assert.equal(r.halfWidth, 17);
    assert.ok(r.arc >= 120 && r.arc <= 160, `${r.name} arc=${r.arc}`);
    assert.ok(r.chord >= 600 && r.chord <= 720, `${r.name} chord=${r.chord}`);
    assert.ok(r.flightFrames >= 110 && r.flightFrames <= 230, `${r.name} flightFrames`);
    assert.ok(r.target && r.foot && r.lip);
  }
  for (const b of p.barriers) {
    assert.equal(b.optional, true);
    assert.ok(b.bypass > 40, `${b.id} leaves wide bypass`);
    assert.equal(b.halfSpan, 19.6);
  }
  assert.equal(p.mechanics.type, 'boostPads');
  assert.equal(p.mechanics.id, 'starstream_boost');
  assert.equal(p.mechanics.nameZh, '星流加速');
  assert.equal(p.boosts.length, 24);
  for (const b of p.boosts) {
    assert.equal(b.strength, 0.9);
    assert.equal(b.holdFrames, 70);
    assert.equal(b.length, 110);
    assert.equal(b.halfWidth, 22);
    assert.equal(b.color, p.theme.warn);
  }
  assert.equal(p.hazards.length, 0, 'endurance is not a trap course');
  assert.equal(p.pulseGates.length, 0);
  assert.equal(p.boosts.filter((b) => b.tag === 'straight').length, 12);
  assert.equal(p.boosts.filter((b) => /^jump-/.test(b.tag)).length, 12);
});

test('v11 无尽长空：只把本图护甲容量 ×1.3，转向/推进/漂移与手柄操控不加任何私货', () => {
  assert.deepEqual(plain(p.physics), { armorMultiplier: 1.3 });
  const config = readText(ROOT, 'client', 'src', 'config.js');
  assert.ok(config.includes("id: 'endless', order: 6, name: 'ENDLESS HORIZON', nameZh: '无尽长空'"));
  assert.match(config, /armorBonusPct:\s*30/);
  assert.ok(config.includes("mechanicId: 'starstream_boost', mechanicKind: 'boostPads', mechanicZh: '星流加速'"));

  const tp = readText(hexgl, 'hexrush-trackpack.js');
  assert.match(tp, /var ORDER = \[[^\]]*'endless'\]/);
  assert.match(tp, /ns\.applyTrackPhysics = function \(shipControls\)/);
  assert.match(tp, /phys\.armorMultiplier != null/);
  assert.match(tp, /shipControls\.maxShield = mult;/);
  assert.match(tp, /if \(th\.pattern === 'horizon'\)/);
  assert.match(tp, /if \(th\.backdrop === 'horizon'\)/);
  assert.match(tp, /Number\(pack\.worldSize\) \|\| 6000\.0/);

  const bridge = readText(hexgl, 'race-bridge.js');
  assert.match(bridge, /applyTrackPhysics\(ship\)[\s\S]{0,1200}engine\.reset\(\);/, 'armor applied before reset so capacity refills');
  assert.match(bridge, /armor: ship \? \{ maxShield: ship\.maxShield, shieldPoints: ship\.shield, bonusPct:/);
  // 基础操控仍然只来自既有 tweakShipControls；新图不写自己的 thrust/angularSpeed/drift 数值。
  for (const forbidden of ['thrust', 'angularSpeed', 'airResist', 'driftYawBoost', 'driftChargeRate']) {
    assert.ok(!new RegExp(`["']?${forbidden}["']?\\s*:`).test(readText(ROOT, 'design', 'exports', 'track-endless.json')), `endless manifest must not override ${forbidden}`);
  }
  for (const id of CORE) {
    const phys = packs[id].physics;
    assert.ok(!(phys && phys.armorMultiplier), `${id} keeps default armor`);
  }
  const city = readText(hexgl, 'bkcore', 'hexgl', 'tracks', 'Cityscape.js');
  assert.match(city, /if \(pack\.mapSize && pack\.worldSize\) this\.pixelRatio = Number\(pack\.mapSize\) \/ Number\(pack\.worldSize\)/);
  assert.match(city, /shipControls\.collisionPixelRatio = this\.pixelRatio;/);
  assert.match(city, /shipControls\.heightPixelRatio = this\.pixelRatio;/);

  // 手机手柄和键盘输入走同一套 InputManager，此图不改输入解释与控制器。
  const store = readText(ROOT, 'desktop', 'offline-store.cjs');
  assert.match(store, /id: 'endless', name: 'ENDLESS HORIZON', nameZh: '无尽长空'/);
  assert.match(store, /endless: Object\.freeze\(\{\s*sprint: rule\(600_000, 480_000, 420_000\),\s*circuit: rule\(1_800_000, 1_440_000, 1_260_000\),\s*grandprix: rule\(1_740_000, 1_380_000, 1_200_000\)/);
  const backend = readText(ROOT, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'game', 'AchievementService.java');
  assert.match(backend, /tracks\.put\("endless", modeRules\(\s*new StarRule\(600_000L, 480_000L, 420_000L\),\s*new StarRule\(1_800_000L, 1_440_000L, 1_260_000L\),\s*new StarRule\(1_740_000L, 1_380_000L, 1_200_000L\)\)\);/);
  // 联机中继同样要容纳放大后的坐标域与 130 护甲；普通图仍保持 100 上限。
  const arenaJava = readText(ROOT, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'arena', 'ArenaService.java');
  assert.match(arenaJava, /WORLD_COORD_LIMIT = 6000\.0/);
  assert.match(arenaJava, /maxShieldFor\(Room room\)/);
  assert.ok(arenaJava.includes('"endless".equals(room.trackId) ? 130 : 100'));
  assert.match(arenaJava, /p\.x = clamp\(doubleField\(node, "x", p\.x\), -WORLD_COORD_LIMIT, WORLD_COORD_LIMIT\)/);
  const arenaApp = readText(ROOT, 'client', 'public', 'arena', 'js', 'app.js');
  assert.match(arenaApp, /_shieldCap\(\)/);
  assert.match(arenaApp, /shield \/ shieldCap \* 100/);
});

test('v11 无尽长空：4096² 物理图与扩展世界元数据齐全', () => {
  assert.equal(p.mapSize, 4096);
  assert.equal(p.worldSize, 12000);
  assert.equal(manifest.mapSize, 4096);
  assert.equal(manifest.worldSize, 12000);
  assert.equal(manifest.lapLength, p.lapLength);
  assert.equal(manifest.jumpCount, 12);
  assert.equal(manifest.barrierCount, 12);
  assert.equal(manifest.mechanic.boostCount, 24);
  for (const key of ['collision', 'height']) {
    const url = key === 'collision' ? p.collisionUrl : p.heightUrl;
    const buf = fs.readFileSync(path.join(hexgl, url));
    assert.equal(buf.readUInt32BE(16), 4096, `${key} PNG width`);
    assert.equal(buf.readUInt32BE(20), 4096, `${key} PNG height`);
  }
  assert.equal(arena.tracks.endless.physics.armorMultiplier, 1.3);
  assert.equal(arena.tracks.endless.mapSize, 4096);
  assert.equal(arena.tracks.endless.worldSize, 12000);
});

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}
