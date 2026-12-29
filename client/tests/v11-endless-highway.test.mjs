// v11.1 ENDLESS HIGHWAY 无尽公路：非环形、单向前进的“沙漠巴士式”无尽地图回归。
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
const plain = (v) => JSON.parse(JSON.stringify(v));
const CORE = ['aurora', 'magma', 'neon', 'cryo', 'solar'];

function loadPacks() {
  const sandbox = { window: {} };
  vm.runInNewContext(readText(dataDir, 'track-packs.js'), sandbox, { filename: 'track-packs.js' });
  return plain(sandbox.window.HEXRUSH_TRACK_PACKS);
}
const packs = loadPacks();
const p = packs.endless;
const manifest = readJson(ROOT, 'design', 'exports', 'track-endless.json');
const arena = readJson(dataDir, 'arena-tracks.json');
const index = readJson(dataDir, 'tracks-index.json');

test('v11.1 无尽公路是开放式单向道路：不闭合、不回程、不走环，z 单调增加且始终向前', () => {
  assert.equal(p.id, 'endless');
  assert.equal(p.name, 'ENDLESS HIGHWAY');
  assert.equal(p.nameZh, '无尽公路');
  assert.equal(p.kind, 'open-road');
  assert.ok(p.openRoad && p.openRoad.period === 11200);
  assert.equal(p.finish, null, '没有终点线');
  assert.equal(p.checkpoints.length, 0, '没有检查点/圈');
  assert.equal(manifest.generation.closedLoop, false);
  assert.equal(manifest.generation.oneWay, true);
  assert.equal(arena.tracks.endless.finish, null);
  assert.equal(arena.tracks.endless.checkpoints.length, 0);
  assert.deepEqual(arena.order, [...CORE, 'endless']);
  assert.equal(index.kind, undefined);
  assert.equal(index.order.at(-1), 'endless');
  assert.equal(index.tracks.at(-1).openRoad.period, 11200);
  // The route is one open polyline from the low end to the high end — never closed back.
  assert.equal(p.route.length, 486);
  assert.ok(p.route.at(-1)[1] - p.route[0][1] > 14500);
  assert.notDeepEqual(p.route[0], p.route.at(-1));
  for (let i = 1; i < p.route.length; i++) {
    const dz = p.route[i][1] - p.route[i - 1][1];
    assert.ok(dz > 29.9 && dz < 30.1, `strict +Z at sample ${i}: dz=${dz}`);
    assert.ok(Math.abs(p.route[i][1] - p.route[i - 1][1]) >= Math.abs(p.route[i][0] - p.route[i - 1][0]) * 2.3,
      'forward component dominates lateral bend');
  }
  // No closed-loop tangent ever flips backwards, and there is no return lane at another z band.
  for (let i = 1; i < p.route.length; i++) assert.ok(p.route[i][1] > p.route[i - 1][1]);
  assert.deepEqual(Object.keys(p.openRoad.curve).sort(), ['a1', 'a2', 'a3']);
});

test('v11.1 无尽公路只有缓弯和轻坡：最小曲率半径远大于所有环形赛道', () => {
  assert.ok(manifest.minRadius > 2900, `minRadius=${manifest.minRadius}`);
  for (const id of CORE) {
    const m = readJson(ROOT, 'design', 'exports', `track-${id}.json`);
    assert.ok(manifest.minRadius > m.minRadius * 10, `highway ${manifest.minRadius} vs ${id} ${m.minRadius}`);
  }
  // Rebuild curvature in x-z from the exported centreline; all curvature is tiny.
  let maxCurv = 0;
  for (let i = 1; i < p.route.length - 1; i++) {
    const a = p.route[i - 1], b = p.route[i], c = p.route[i + 1];
    const ax = a[0] - 2 * b[0] + c[0], az = a[1] - 2 * b[1] + c[1];
    const speed2 = (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2;
    maxCurv = Math.max(maxCurv, Math.hypot(ax, az) / Math.pow(Math.sqrt(speed2) / 2, 3));
  }
  // z is parameter, curvature ≈ |x''(z)|; compare against the period formula.
  const k = 2 * Math.PI / 11200;
  const formulaMax = (470 + 4 * 90 + 9 * 28) * k * k;
  assert.ok(formulaMax < 0.0005, `curvature bound ${formulaMax}`);
  assert.ok(maxCurv < 0.006, 'sampled centreline contains only very gentle curvature');
  assert.ok(manifest.maxGrade < 0.09, `grade=${manifest.maxGrade}`);
  assert.ok(p.elevation.max - p.elevation.min > 180 && p.elevation.max < 330);
  assert.ok(manifest.arcLengthBaked > 14800 && manifest.period === 11200);
});

test('v11.1 无尽公路：周期性缓弯长路反复提供可飞跃的坡与加速带', () => {
  assert.equal(p.openRoad.rampsPerPeriod, 2);
  assert.equal(p.openRoad.padsPerPeriod, 4);
  assert.equal(manifest.rampsPerPeriod, 2);
  assert.equal(manifest.padsPerPeriod, 4);
  // Three baked ramp copies cover two reachable launches plus the next-period ramp visible ahead of the horizon rebase.
  assert.deepEqual(p.jumps.ramps.map((r) => [r.series, r.lip.z]), [['A', -4400], ['B', 1400], ['A', 6800]]);
  assert.equal(p.barriers.length, 3);
  for (const r of p.jumps.ramps) {
    assert.equal(r.length, 74);
    assert.equal(r.halfWidth, 17);
    assert.ok(r.arc >= 140 && r.arc <= 155);
    assert.ok(r.chord >= 640 && r.chord <= 690);
    assert.ok(r.flightFrames >= 110 && r.flightFrames <= 230);
    assert.ok(r.target.z > r.lip.z && r.foot.z < r.lip.z);
    assert.ok(r.chord > 0 && r.pathLength > r.chord);
  }
  // A copy exactly one period later is the same forward road continuing beyond the wrap.
  const a0 = p.jumps.ramps[0], a1 = p.jumps.ramps[2];
  assert.equal(a1.lip.z - a0.lip.z, 11200);
  assert.ok(Math.abs(a1.lip.x - a0.lip.x) < 0.001 && Math.abs(a1.lip.y - a0.lip.y) < 0.001, 'periodic replica');
  for (const b of p.barriers) {
    assert.equal(b.optional, true);
    assert.ok(b.bypass > 45, 'wide bypass lane beside each flyable energy gate');
  }
  assert.equal(p.boosts.length, 6);
  assert.deepEqual(p.boosts.map((b) => b.z), [-5400, -4550, -1400, 1250, 5800, 6650]);
  assert.equal(p.boosts.filter((b) => b.tag === 'straight').length, 3);
  assert.equal(p.boosts.filter((b) => b.tag.startsWith('ramp-')).length, 3);
  for (const b of p.boosts) {
    assert.equal(b.strength, 0.9);
    assert.equal(b.holdFrames, 70);
    assert.equal(b.length, 120);
    assert.equal(b.halfWidth, 24);
  }
  // Each ramp's feeding pad sits before its foot; the next-period pad also lines up with the next-period ramp.
  assert.ok(p.boosts.find((b) => b.tag === 'ramp-A').z + 60 < a0.foot.z);
  assert.ok(p.boosts.filter((b) => b.tag === 'ramp-A')[1].z + 60 < a1.foot.z);
  assert.equal(p.hazards.length, 0, 'no traps: bends are calm, not a punishment');
  assert.equal(p.pulseGates.length, 0);
  assert.equal(p.jumps.config.openRoad, true);
  assert.equal(p.arrows.filter((a) => a.kind === 'jump').length, 3);
  assert.ok(p.arrows.filter((a) => a.kind === 'straight').length >= 15, 'long calm highway uses straight runway markers');
  assert.ok(p.arrows.every((a) => ['jump', 'straight'].includes(a.kind)), 'curve is so gentle no sharp turn chevrons are needed');
});

test('v11.1 无尽公路不改车辆/手柄操控：仅护甲容量 ×1.3，开放路由与坐标 rebase 接线完整', () => {
  assert.deepEqual(plain(p.physics), { armorMultiplier: 1.3 });
  for (const id of CORE) assert.ok(!(packs[id].physics && packs[id].physics.armorMultiplier));
  const config = readText(ROOT, 'client', 'src', 'config.js');
  assert.ok(config.includes("id: 'endless', order: 6, name: 'ENDLESS HIGHWAY', nameZh: '无尽公路'"));
  assert.match(config, /openRoad:\s*true/);
  assert.match(config, /armorBonusPct:\s*30/);
  const tp = readText(hexgl, 'hexrush-trackpack.js');
  assert.ok(tp.includes("var ORDER = ['aurora', 'magma', 'neon', 'cryo', 'solar', 'endless']"));
  assert.match(tp, /ns\.openRoad = !!\(pack && pack\.openRoad\)/);
  assert.match(tp, /function neighborIndex\(i, d, count\)/);
  assert.match(tp, /if \(ns\.openRoad && i \+ 1 >= N\) break;/);
  assert.match(tp, /if \(p\.openRoad\) \{[\s\S]{0,350}finish: null, checkpoints: \[\]/);
  assert.match(tp, /ns\.applyTrackPhysics = function \(shipControls\)/);
  assert.match(tp, /shipControls\.maxShield = mult;/);
  for (const forbidden of ['thrust', 'angularSpeed', 'airResist', 'driftYawBoost', 'driftChargeRate']) {
    assert.ok(!new RegExp(`"${forbidden}"\s*:`).test(readText(ROOT, 'design', 'exports', 'track-endless.json')));
  }
  const bridge = readText(hexgl, 'race-bridge.js');
  for (const marker of ['function resetOpenRoad(', 'function updateOpenRoad(', 'pos.z = nextZ;', 'openRoadState.wraps++', 'distanceKm: openRoadState.travelled / 1000', 'forwardOnly: true']) assert.ok(bridge.includes(marker), marker);
  assert.match(bridge, /openRoadState\.travelled = Math\.max\(0, \(rawZ - openRoadState\.startZ\) \+ openRoadState\.wraps \* openRoadState\.period\)/);
  assert.match(bridge, /var ghostsOn = cfg\.ghosts === true && !isOpenRoad\(\)/);
  assert.match(bridge, /return !!\(activeTrack && activeTrack\.openRoad\);/);
  const gameplay = readText(hexgl, 'bkcore', 'hexgl', 'Gameplay.js');
  assert.match(gameplay, /HEXRUSH_ACTIVE_TRACK\.openRoad\)[\s\S]{0,220}return;/);
  assert.match(gameplay, /hexrushSectors && !\(typeof HEXRUSH_ACTIVE_TRACK/);
  const items = readText(hexgl, 'hexrush-items.js');
  assert.match(items, /HEXRUSH_ACTIVE_TRACK\.openRoad\)/);
  assert.match(items, /if \(state\.openRoad\) \{[\s\S]{0,250}state\.active = false/);
  const ship = readText(hexgl, 'bkcore', 'hexgl', 'ShipControls.js');
  assert.match(ship, /if\(js\.config && js\.config\.openRoad\) js\.assistFrames = 0;[\s\S]{0,80}else js\.assistFrames = 120;/);
  const city = readText(hexgl, 'bkcore', 'hexgl', 'tracks', 'Cityscape.js');
  assert.match(city, /this\.pixelRatio = Number\(pack\.mapSize\) \/ Number\(pack\.worldSize\)/);
  // Input mappings are untouched: keyboard still comes from the same InputManager; phone code is not patched here.
  const input = readText(ROOT, 'client', 'src', 'input', 'input.js');
  assert.ok(input.includes("steer: (right ? 1 : 0) - (left ? 1 : 0)") && input.includes("throttle: down.has('KeyW')"));
});

test('v11.1 无尽公路：大图4096²/16000世界与45★排名规则隔离', () => {
  assert.equal(p.mapSize, 4096);
  assert.equal(p.worldSize, 16000);
  assert.equal(manifest.mapSize, 4096);
  assert.equal(manifest.worldSize, 16000);
  assert.equal(manifest.jumpCount, 3);
  assert.equal(manifest.barrierCount, 3);
  assert.equal(manifest.boosterCount, undefined);
  for (const key of ['collision', 'height']) {
    const url = key === 'collision' ? p.collisionUrl : p.heightUrl;
    const buf = fs.readFileSync(path.join(hexgl, url));
    assert.equal(buf.readUInt32BE(16), 4096, `${key} PNG width`);
    assert.equal(buf.readUInt32BE(20), 4096, `${key} PNG height`);
  }
  const store = readText(ROOT, 'desktop', 'offline-store.cjs');
  assert.match(store, /const RANKED_TRACKS = Object\.freeze\(\['aurora', 'magma', 'neon', 'cryo', 'solar'\]\)/);
  assert.match(store, /const TOTAL_STARS = RANKED_TRACKS\.length \* MAX_STARS_PER_TRACK; \/\/ 45/);
  const javaCatalog = readText(ROOT, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'game', 'TrackCatalog.java');
  assert.match(javaCatalog, /RANKED_IDS = List\.of\("aurora", "magma", "neon", "cryo", "solar"\)/);
  const javaAch = readText(ROOT, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'game', 'AchievementService.java');
  assert.match(javaAch, /if \(!TrackCatalog\.RANKED_IDS\.contains\(track\)\) continue;/);
});
