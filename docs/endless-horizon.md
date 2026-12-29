# v11.0.0 · ENDLESS HORIZON 无尽长空

> 一张为“耐力”而生的第六赛道：单圈 131.4 km，预计约 6 分 05 秒；用漫长星轨、大半径回旋、持续加速带与十二次腾空，满足“开着开着开始怀疑人生”的长距离驾驶。

## 1. 设计结果

| 项目 | 数值 / 行为 |
|---|---|
| 赛道 ID / 名称 | `endless` · **ENDLESS HORIZON 无尽长空** |
| 位置 | 大厅第 06 张地图，接在五条核心赛道之后 |
| 形状 | `serpentine`：12 段超长星轨、双向大回旋串联的单向耐力环道 |
| 实际烘焙单圈长度 | **131 422.6 世界单位（界面记 131.4 km）**，是既有五条核心赛道（21.0–32.1 km）的 **4.1–6.3 倍** |
| 曲率估算单圈 | **365.1 s ≈ 6:05**；三圈正赛/大奖赛约 394 km |
| 最小曲率半径 | **494.9**；既有 v8 随机赛道最小半径 124–125，原版 Aurora 221。耐力天路的最紧回旋仍比既有最宽弯道大 2.2 倍以上 |
| 曲率分布 | 约 75% 的站点位于近似直线或半径 4 300+ 的极缓弧上；没有直角弯、连续发卡弯或急折 |
| 路线间距 | 相邻航段最小净距约 980.6，远超 2×半宽；大半径回旋之间不会互相挤压 |
| 高程 | 90–1 010，跨度 920；最大坡度 14.25%，低于全场上限 16% |
| 路面半宽 | 实际烘焙 61.52（设定 64；4096² 图上 43 px 路面），接近原版 Aurora 的 62.63，明显宽于 v8 赛道 |
| 世界 / 物理图 | 12 000×12 000 世界空间，4096×4096 的 `collision.png` / `height.png`，像素比例与原 2048²/6000 相同（约 0.3413 px/单位） |
| 主题 | `horizon` 晨昏星海：橙金晨光地平线、冷蓝星轨与深靛高架；全新路面纹样、天空、地面星图 |

### 路线为什么“长而不折磨”

`tools/build-tracks.py` 的 `serpentine_dense` 生成 12 条横向航段，相邻航段在左右两端交替用半径 500 的半圆连接；末段经外环返航闭合。`wave=180 / cycles=1.6` 仅给每段添加轻微缓波，不改变最小弯半径（仍约 495）。长直道视野可以看到下一个弯或高架逐渐消失在地平线，却要跑很久才到；一圈共 4 381 个采样点。

### 加速与飞跃

- **12 座 MAGLEAP 星轨飞跃**：每一段星轨长直道一座，命名为 FIRST LIGHT、STARFALL LEAP、COMET ARC、MILKY VAULT、ZENITH RUSH、NEBULA SOAR、ORBIT BREAK、QUASAR DIVE、EON LEAP、SOLAR WING、AFTERGLOW、DAWN BREAKER。沿用现有 `build_jumps` 的实体坡、抛物线落点、可绕行侧道与能量闸；弧高 126–154、弦长约 620–700、飞行 115–130 帧。
- **24 条星流加速带 `STARSTREAM BOOST`**：12 条紧贴每座飞跃坡前，另 12 条自动布设在较平缓星轨上。尺寸 110×44、`strength=0.9`、`holdFrames=70`，复用 `boostPads` 加速规则与视觉，冷却 2 秒。拦截性陷阱与流沙坑数量均为 0，本图按纯高速耐力思路设计。
- **30 个常规道具箱**仍随路线排布；它们与通用竞速内核一致，不改动任何道具规则。

### 护甲强化：只动本图的容量

- `design/exports/track-endless.json` 与运行时包中：`physics = { "armorMultiplier": 1.3 }`，不含任何 thrust / angularSpeed / airResist / drift 等操控覆盖。
- `hexrush-trackpack.js` 新增 `applyTrackPhysics(shipControls)`：按当前 pack 应用可选加值；耐力图仅把 `maxShield` 设为 `1.3 × 基础值`。
- `race-bridge.js` 在 `engine.tweakShipControls()` 之后、`reset()` 之前调用，使赛艇在发车/重开时自动补满 1.3 护甲点；`updateMechanics` 每帧保持该容量。
- 碰撞仍扣同样绝对伤害，但血池更大：新秀调校基础容量 1.0、单次最大碰撞伤害约 0.048；本图 1.3 点容量可以承受更多次碰撞。HUD 以 130 为满值显示，起始旁注「星流加速 · 护甲 +30%」；速度 600/极速 700 上限、转向速率、推进/刹车/漂移/道具/护盾回复规则全部共用。
- 其它五张图 `physics` 不含 `armorMultiplier`，护甲不变。

## 2. 操控不变的边界

本次改动没有编辑以下文件中的车辆物理或手机手柄输入逻辑：

- `ShipControls.js`（推进、转向、漂移、碰撞、跳跃）
- `input.js` / `main.js` 键盘与 `Mobile` 输入归一化路径
- `controller/` 手机横屏陀螺仪、按钮与 WebSocket 帧
- 五船驾驶物理仍完全一致；Feisar 等仅视觉 / 属性目录未改

新增的 `applyTrackPhysics` 只承载赛道可选修正，沿用 Cryo 原有的 `driftChargeRate/driftMinCharge` 通道，并追加 `armorMultiplier`。因此键盘与手机手柄仍向同一个 `InputManager → race-bridge postMessage → ShipControls.externalInput` 通路发输入。

## 3. 大世界的运行时适配

既有渲染与物理默认 2048²/6000，本次把各 pack 已有但未被消费的 `mapSize/worldSize` 字段真正接入：

1. `Cityscape.applyTrackPack` 为当前 pack 计算 `pixelRatio = mapSize/worldSize`；`buildScenes` 的 `collisionPixelRatio`、`heightPixelRatio` 都用该值。
2. `hexrush-arena.makeMaps` 回退链兼容 `ctx.track.pixelRatio`，使道具、检查门、障碍和贴花全部与放大后的物理图对齐。
3. `hexrush-trackpack` 的地面随 `worldSize` 放大、纹理重复倍率同比缩放；大气光球覆盖新的星海并只对放大世界增量生成。
4. 5 条旧赛道仍为 2048²/6000，所有数值与路径不变。耐力图的原始路线不越界，路面半宽完全落在 4096² 物理图内。

## 4. 生态接线

- 客户端 `config.js` 增加第六张地图元数据（`armorBonusPct: 30`）；大厅自动显示 6 张地图卡、6 个榜单标签，星产出与页脚由硬编码 45 更新为动态 54。
- `desktop/offline-store.cjs`、Java `TrackCatalog.java`、`AchievementService.java` 与 `ArenaService.java` 同步 `endless`。每赛道仍 9★，总计 **54★**；三档阈值（1★/2★/3★ 毫秒）：
  - 单圈冲刺：600 000 / 480 000 / 420 000
  - 三圈正赛：1 800 000 / 1 440 000 / 1 260 000
  - 极速大奖赛：1 740 000 / 1 380 000 / 1 200 000
- 飞艇定价保持 0/4/8/13/19，收费合计 44★；总产出增加后余量由 1★ 变为 10★，没有新增付费点。
- 联机房间白名单接受 `endless`；内嵌网关单局最大时长默认从 10 分钟提升到 **40 分钟**（`snowrush.arena.max-race-ms`，可用 `ARENA_MAX_RACE_MS` 覆盖），否则耐力三圈可能被服务端提前判超时。
- 单人离线/线上成绩校验维持 1 小时上限，足以容纳耐力圈。

## 5. 可重复生成与构建

```powershell
# 需要带 numpy / scipy / Pillow 的 Python；生成 6 个 pack、物理图、manifest 与预览
cd F:\snow\SnowRush
python tools\build-tracks.py

# 前端生产构建 + 测试
cd client
npm run build
npm test

# 同步到 Spring Boot 静态资源 / Electron 桌面游戏目录
cd ..
node tools\sync-static.mjs
node desktop\scripts\sync-game.mjs

# 后端、桌面回归
cd backend ; mvn -B test
cd ..\desktop ; npm test
```

生成器变更：`build-tracks.py` 新增第六个 spec，`build_track` 可为单赛道临时切换 MAP/WORLD/RATIO 并写回 pack/manifest 的 `mapSize/worldSize`；`write_outputs` 的 index/arena 也携带尺寸。生成的 `track-packs.js`、`tracks-index.json`、`arena-tracks.json`、`design/exports/track-endless.json`、`design/previews/tracks-v8-overview.png` 以及两张 4096² PNG 一并纳入版本控制。

## 6. 验证记录

### 自动化测试

- `cd client && npm test`：**87 / 87 通过**（含新增 `tests/v11-endless-horizon.test.mjs` 4 项：几何半径/长度/清距、12 跳 24 带、护甲只加容量且不改操控、4096² 与联机中继护甲/坐标边界）。
- `cd desktop && npm test`：**43 / 43 通过**（离线档案六赛道 54★、边界阈值、商店与 HTTP 服务）。
- `cd backend && mvn -B test`：**60 / 60 通过**（含 Java 阈值与 54★ 余量、联机房间接受 `endless`）。
- `npm run build` + `node tools/sync-static.mjs` + `node desktop/scripts/sync-game.mjs` 成功；重新打包 `desktop/out/HexRush-win32-x64/HexRush.exe` 并核验 SHA-256 与随包 `.sha256` 一致。

### 实机完整单圈（隔离测试车手 EndlessPilot）

用键盘事件配合实时遥测转向，在最终验证前的同版本 v11 客户端连续跑完 **ENDLESS HORIZON · 单圈冲刺 · Feisar** 一整圈；游戏自身计圈、结算并写入隔离的离线档案：

- **成绩：06:05.388（365,388 ms），3 / 3 星**，成绩单确认为最快单圈及个人最佳；预计值 365.1 s 与实际误差约 0.3 s。
- **极速纪录 690 km/h**（基础600，星流加速触发时实测690），全程 **12 次飞跃全部完成**，**星流加速带命中 24 次**（覆盖全部 24 条）。
- **护甲自始至终为 1.30 容量**；完赛时剩余 0.772 点、HUD显示77。整圈只有11次碰撞，单一护甲池撑完全程，没有中途损毁。
- 轨迹上依次通过3检查点并回终点，完整性由 `lapsCompleted=1`、`lapTimesMs=[365388]` 与结算结果页确认。

> 实跑期间发现并修复了一个只影响统计显示的旧缺陷：星流/熔岩这类以几何实现的加速带此前不增加结算“氮气带触发”数字（该圈遥测的 `mech.padHits=24` 但 `stats.boostCount=0`）。最终版在每次 `boostPads` 真正触发时同步累加 `stats.boostCount`，并已用最终打包的 exe 再次实测：第一次星流加速触发后速度600→690 km/h、`boostCount` 0→1、首座 MAGLEAP 使 `jumps` 0→1；显示不再漏计。

### 最终打包 exe 冒烟

从 `desktop/out/HexRush-win32-x64/HexRush.exe`（重新打包的最终产物）冷启动隔离档案：主菜单→单人竞速→大厅读到6张地图、54★与“无尽长空 / 护甲+30%”卡片；进入 `race.html?v=8&track=endless` 后 4096² 地图与高架正常渲染，HUD 初始护甲 **130**（远程调试快照 `maxShield=1.3, shieldPoints=1.3, bonusPct=30`）。键盘起步穿过首条星流加速带和首座飞跃：690 km/h、`boostCount=1`、`jumps=1`、护甲保持130；无运行时报错。

### 联机边界

- Java `ArenaService` 中继将坐标钳制从 ±5000 扩到 ±6000（新图路线±5902，旧图更不受影响）；`endless` 房间的护甲遥测允许0–130，其它图仍0–100。
- 联机 HUD 用原始护甲值显示并除以本图容量归一化血条宽度，控制器遥测/发车都按房间地图处理。
- 未在本机用第二台实体电脑/真机手机打完整局联机；协议层白名单、边界、离线/后端阈值已由上述自动化测试覆盖，联机仅完成代码与启动链路校验。
