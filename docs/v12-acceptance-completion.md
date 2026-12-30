# HexRush 验收补齐说明 · v12（单机为主，不租公网服务器）

## 1. 本次实际补齐范围

本次在隔离副本中修改 **backend/**、**controller/**、桌面版本与运维脚本，不改变桌面版默认离线单机玩法，不要求租用任何公网服务器。最终已重新构建并验证 **桌面版 0.6.0** 安装包。

| 评分项 | 本次新增能力 | 说明 |
|---|---|---|
| D 用户端/管理端 | 用户自助修改昵称、默认飞船、音量、体感开关、密码；管理员在用户详情页修改昵称与游戏属性/信息 | 对已有在线/本地后端生效；独立离线桌面存档是另一套本地存储，未与其同步 |
| D 权限与审计 | `admin_user.role`：`SUPER_ADMIN` / `USER_ADMIN` / `OPS`；数据库操作审计日志 | 默认 `admin` 为 `SUPER_ADMIN`；角色每次从数据库读取，不缓存在会话 |
| E 运营端 J2EE Web | Spring Boot + Thymeleaf 的 `/ops` 运营端；`/ops/metrics` JSON；展示数据库、Netty、连接数、房间、用户、订单、权益、运行时间、最近日志与审计 | 页面每 10 秒自动刷新；纯本地 H2 也可演示，不需要公网 |
| F 模拟支付/增值 | 三件数字商品；模拟订单状态机；创建与支付幂等；成功才发权益；失败/取消分支；支付流水与对账；运营端财务对账按钮与日志 | **仅课程模拟支付**，不接真实渠道、不产生真实扣款；支付成功履约同步写入既有皮肤商店 `user_skin`，`GET /api/shop` 返回 `owned=true`（`price_paid=0`，不扣成就星）；不修改 3D 模型贴图文件本身 |
| B 外设原始三轴 | 手机手柄优先消费 `DeviceMotionEvent.accelerationIncludingGravity` 的真实 x/y/z（m/s²），归一化后进入原有校准、滤波、死区与映射；无效/断流回退 `deviceorientation` | 已补自动测试；实体手机真机采集与现场演示仍需团队用真机完成，详见外设实测指南 |

## 2. 数据库升级

`backend/src/main/resources/db/schema.sql` 新增/扩展：

- `user`：`ship_id`、`sound_volume`、`motion_enabled`。
- `admin_user`：`role`。
- 新表：`admin_audit_log`、`mock_order`、`payment_transaction`、`payment_event`、`user_entitlement`、`reconciliation_log`。

`SchemaUpgrader` 会对已有数据库幂等补列，新建表由 `schema.sql` 的 `CREATE TABLE IF NOT EXISTS` 创建。H2 与 MySQL 模式均可运行。

## 3. 本地演示方式

```powershell
cd F:\snow\SnowRush\backend
mvn -o test
mvn -o -DskipTests package
java -jar target\snowrush-backend-0.1.0.jar --spring.profiles.active=h2 --server.ssl.enabled=false --snowrush.gateway.ssl-enabled=false
```

浏览器打开 `http://127.0.0.1:18080/admin/login`（若命令行改过 `SERVER_PORT` 则用实际端口）。默认演示管理员为 `admin / admin123`，属于 `SUPER_ADMIN`，登录后访问：

- `http://localhost:8443/admin/users`：用户列表、详情、改资料/游戏属性、调积分、封禁。
- `http://localhost:8443/ops`：运营总览、实时日志、审计、模拟订单、财务对账。
- `http://localhost:8443/ops/metrics`：同数据的 JSON（需已登录且有权限的会话）。

正式使用前必须修改默认管理员口令、`JWT_SECRET`、数据库口令和 keystore 口令。角色矩阵：

| 角色 | `/admin/**` 用户管理 | `/ops/**` 运营端 |
|---|---|---|
| `SUPER_ADMIN` | 允许 | 允许 |
| `USER_ADMIN` | 允许 | 拒绝 |
| `OPS` | 拒绝 | 允许 |

## 4. 模拟支付 API

所有响应均带 `simulationOnly: true` 或来自 `MOCK_SANDBOX`。用户需 Bearer token。

| 方法/路径 | 作用 |
|---|---|
| `GET /api/pay/products` | 商品目录与“仅模拟”声明 |
| `POST /api/pay/orders` | 创建订单；必须带 `Idempotency-Key` 请求头或请求体 `idempotencyKey` |
| `GET /api/pay/orders` | 我的订单 |
| `POST /api/pay/orders/{orderNo}/pay` | `{"result":"success"}` 或 `{"result":"fail"}`；成功发权益，重复请求幂等返回回执 |
| `POST /api/pay/orders/{orderNo}/cancel` | 取消 PENDING 订单 |
| `GET /api/pay/orders/{orderNo}/events` | 该订单状态事件（仅本人） |
| `GET /api/pay/entitlements` | 我已获得的数字权益 |
| `POST /ops/reconcile` | 运营会话下执行本地订单与模拟通道流水对账并写日志 |

状态机：`CREATED → PENDING → PAID → FULFILLED`；待支付可转 `FAILED` 或 `CANCELLED`。失败/取消不发权益；同一用户同一商品只能拥有一份权益；成功支付流水与本地已支付订单按笔数、金额核对。

## 5. 外设三轴改动

- `controller/js/core.js` 新增 `normalizeDeviceGravity(raw)`：严格要求 x/y/z 都是有限 number，按约 9.80665 m/s² 归一化并校验合向量，占位全零、null、NaN、异常量级一律返回 null。
- `createTiltMapper` 优先使用真实三轴重力；校准中立位同时记录 gx/gy/gz；原始 x/y/z 继续进入低通滤波并映射到 steer/throttle/brake。DeviceMotion 不可用或断流时保持原方向角回退。
- `controller/js/app.js` 同时注册 `deviceorientation` 与 `devicemotion`，原始三轴优先；调试快照增加 `rawSamples/rawAt/source/rawGravity/gx/gy/gz`，便于真机取证。
- 已同步到 `backend/src/main/resources/static/controller/js/`。

## 6. 仍不由代码替代的验收证据

以下必须由团队真实完成，不能用合成测试或文案代替：

- 实体 Android/iPhone 上的授权、真实 x/y/z 读数截图/视频、左右倾与前后倾控制、异常处理、延迟体感记录。
- 两台物理电脑同一真实 Wi-Fi/交换机下的建房、入座、同步发车、断线重连录屏与日志。
- 团队成员真实分工、周计划、互评签字与逐项 AI 使用台账。
- 真实平台发布链接、≥20 位真实用户原始反馈及改进闭环。
- 不租服务器则“部署上线 +10”按 0 处理，不伪造上线指标。

## 7. 桌面端内嵌管理员登录与双端控制台（0.6.0 增补）

- 入口：游戏页「车手登录」弹窗新增「管理员登录」tab（与「登录」「注册新车手」并列）。未登录管理员时 `#admin-panel` 不渲染任何内容；仅管理员登录成功后，弹窗内才动态出现「用户端」（用户中心、收银台、游戏主页）与「管理端」（用户管理、游戏信息、成绩记录、公告管理、修改密码、运营端）9 个入口。
- 后端：`desktop/console-host.cjs` 自动拉起随包精简 JRE + `runtime/snowrush-backend-0.1.0.jar`，纯 HTTP 仅监听 `127.0.0.1:18380`（网关 19380；被占用时 REST 与网关成对顺延），数据独立落在 Electron `userData/admin-server/db`（H2 `MODE=MySQL;WRITE_DELAY=0`），`jwt.secret` 首次启动随机生成并落盘。主进程 `adminLogin` 以 `application/x-www-form-urlencoded` POST `/admin/login`，校验 302 会话 Cookie 并回读 `/admin/users`（或 OPS 的 `/ops`）为 200 后才写入 `session.defaultSession` Cookie；`adminLogout` 调 `/admin/logout`、清除 Cookie、关闭控制台。
- 页面呈现：后端对 `/admin/*`、`/ops/*` 发送 `X-Frame-Options: DENY`，因此不用 iframe，而是 `BrowserWindow`（`__console.html` 外壳：左侧 9 项导航、顶栏后退/刷新/返回游戏/退出管理员登录）+ `WebContentsView` 顶层加载后端页面（`console-preload.cjs` 暴露 `hexrushConsole`），`will-navigate` 仅允许内嵌后端地址前缀。
- 验证：桌面单测 54 项（含 `console-host.test.mjs` 3 项与 `local-backend.test.mjs` 3 项真实 JRE 集成、`admin-console-wiring.test.mjs` 5 项接线断言）、客户端 91 项（含 `admin-console-ui.test.mjs`、`quality-param.test.mjs`），四端合计 273/273；打包版 `win-unpacked` CDP E2E 22/22（见 `04文档/测试报告.md` 7.1）。

## 8. 单人模式统一内嵌后端与默认画质修复（0.6.0 修订）

- 画质：网页入口未带 `?quality=` 时 `URLSearchParams.get()` 返回 `null`，`Number(null)=0` 被误判为 0 档低画质（半分辨率、无超采样）导致画面模糊。现客户端入口 `parseQualityParam` 与 arena 入口均显式区分缺省/空串/非法值并回退默认高画质 2 档（打包版实测 `quality=2`、`renderWidth=2560`、`renderHeight=1440`、`renderPixelRatio=2`），显式 0–3 档保持原行为；新增 `client/tests/quality-param.test.mjs` 2 项回归测试。
- 数据统一：主进程启动即拉起内嵌 Java 后端（与管理员控制台同一个 `userData/admin-server` H2 库），`desktop/local-backend.cjs` 负责旧版 `offline-profile.json` 的 scrypt 校验与导入载荷映射，`desktop/server.cjs` 的 `localBackend` 把单人 `/api/*` 全部转发到该后端（`/api/pair` 仍由本机配对服务签发，用户身份取后端 `/api/auth/me`）。旧档案启动时幂等导入用户/成绩/皮肤（不携带密码），后端 `/api/internal/legacy/import|claim` 仅允许回环地址 + 每次启动随机的 `X-Legacy-Token`（环境变量 `SNOWRUSH_LEGACY_TOKEN`，不落盘不写日志）；原用户首次用旧密码登录时，由桌面 Node `crypto.scryptSync` 校验通过后把占位哈希升级为 BCrypt 并重试登录。前端 `/api/auth/login` 返回 401 时自动走此认领重试。
- 效果：主页注册的用户在管理端「用户管理」立即可见；管理端改昵称/积分/封禁对游戏端 `/api/auth/me` 等即时生效；旧用户原密码仍可登录。
- 验证：后端 `LocalImportControllerTest` 1 项、桌面 `local-backend.test.mjs` 3 项、`admin-console-wiring.test.mjs` 新增 1 项、客户端 `quality-param.test.mjs` 2 项；四端合计 273/273（后端 66、客户端 91、手柄 62、桌面 54）；打包版 `win-unpacked` 统一后端/默认画质 CDP E2E 19/19（见 `04文档/测试报告.md` 7.2）。
