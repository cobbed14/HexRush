# HexRush 极速光轨 — 第10组验收构建说明（桌面 0.6.0）

本目录为第10组课程验收提交源码。由 Git `0a3cbde` 及团队工作区后续迭代在隔离副本整理并重新构建，原仓库未跟踪的 D/E/F/三轴模块已并入统一源码与测试。

## 成员分工

- 谢子扬（组长/前端，20244390414）
- 黄毅彬（后端，20244390417）
- 郑锦智（手柄，20244390413）
- 李宇轩（宣传，20244390426）

## 目录与模块

- `client/`：Three.js / HexGL r53 3D 竞速客户端、赛道、道具、联机大厅与皮肤商店。
- `backend/`：Spring Boot 3.5（Java 17）REST + Thymeleaf 管理端/运营端、Netty WS/WSS 网关、JDBC/HikariCP、BCrypt/JWT、模拟支付与权益对账。
- `controller/`：手机网页体感手柄，`DeviceMotionEvent` 原始三轴优先、校准/滤波/死区/量程映射、`deviceorientation` 回退。
- `desktop/`：Electron 桌面壳 0.6.0，内置 JRE 与后端 Jar，支持一键单机/局域网和端口顺延、证书指纹核对；车手登录弹窗内嵌「管理员登录」，登录后显示用户端/管理端 9 个页面并在应用内控制台窗口打开（`console-host.cjs` / `console.html` / `console-preload.cjs`）；单人模式的账号/成绩/皮肤统一走同一内嵌 Java 后端（`local-backend.cjs`，与管理员控制台同一个 H2 库，旧版 `offline-profile.json` 启动时自动迁移），网页入口缺省 `?quality=` 回退默认高画质 2 档。
- `database/`：MySQL 8 建库、完整 v12 表结构、初始化种子与 v11→v12 幂等升级 SQL。
- `scripts/acceptance/`：Windows 本地一键演示、停止、H2/MySQL 备份恢复、MySQL 模式启动与开发证书生成脚本。
- `docs/`：API/手柄协议、数据库运维、v12 补齐说明、第三方许可声明。

## 四端测试（验收环境实测 273/273）

需 JDK 17 与 Node 22；Maven 离线缓存可用时加 `-o`。

```powershell
# 后端（66 项）
cd backend
mvn -o clean package

# 客户端（91 项）、手柄（62 项）、桌面（54 项）
cd ..\client
npm ci   # 或已有 node_modules 时直接 npm test
npm run build
npm test

cd ..\controller
npm test

cd ..\desktop
npm run sync-game
npm test
```

## 本地 J2EE 管理/运营/支付演示（无需公网、无需 MySQL）

Windows PowerShell：

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
$env:JAVA_HOME = "C:\Path\To\JDK17"
.\scripts\acceptance\start-local-demo.ps1 -HttpPort 18280 -GatewayPort 19243 -DataDir ".\runtime-data\acceptance"
```

打开（默认管理员 `admin / admin123`，首次登录请改密）：

- `http://127.0.0.1:18280/admin/login`：用户管理、积分/封禁、公告、游戏信息修改、改密码
- `http://127.0.0.1:18280/ops`：实时运营指标、活跃 WS 连接、房间、订单、日志、审计与对账
- `http://127.0.0.1:18280/account.html`：用户自助资料/属性/密码与皮肤权益
- `http://127.0.0.1:18280/pay/cashier.html`：课程模拟收银台（仅模拟，不扣款）

停止：

```powershell
.\scripts\acceptance\stop-local-demo.ps1 -DataDir ".\runtime-data\acceptance"
```

## 桌面端管理员登录与内嵌双端控制台（0.6.0）

启动 `HexRush.exe` 后，在游戏页打开「车手登录」弹窗并切到「管理员登录」（初始账号 `admin / admin123`，请在控制台「修改密码」中修改）。仅登录成功后弹窗内才渲染：

- 用户端：用户中心 `/account.html`、收银台 `/pay/cashier.html`、游戏主页 `/`
- 管理端：用户管理 `/admin/users`、游戏信息 `/admin/game-info`、成绩记录 `/admin/records`、公告管理 `/admin/announcements`、修改密码 `/admin/password`、运营端 `/ops`

点击入口后在应用内控制台窗口（`__console.html` 外壳 + `WebContentsView` 内嵌后端页面）打开。内嵌管理后端由 `console-host.cjs` 自动拉起：精简 JRE + `runtime/snowrush-backend-0.1.0.jar`，纯 HTTP 仅 `127.0.0.1:18380`（网关 19380，被占用时成对顺延），数据在 Electron `userData/admin-server`（H2 `MODE=MySQL;WRITE_DELAY=0`）。退出管理员会注销后端会话、关闭窗口并清除 Cookie。普通车手登录/注册不受影响，未登录管理员时不显示任何用户端/管理端入口。

## 单人模式统一后端与默认画质（0.6.0 修订）

- 启动桌面端即拉起内嵌 Java 后端（`userData/admin-server/db`，与管理员控制台同一 H2 库）；单人模式 `/api/*` 由 `server.cjs` 转发到该后端，`/api/pair` 仍由本机配对服务签发、用户身份取后端 `/api/auth/me`。主页注册的用户立即出现在管理端「用户管理」，管理端改昵称/积分/封禁对游戏端即时生效。
- 旧版离线档案 `userData/offline-profile.json` 启动时自动幂等导入用户/成绩/皮肤（不携带密码）；原用户首次用旧密码登录时由桌面 Node `crypto.scryptSync` 校验通过后调用后端 `/api/internal/legacy/claim` 升级为 BCrypt 并自动重试登录（两个内部接口仅允许回环地址 + 每次启动随机的 `SNOWRUSH_LEGACY_TOKEN`）。
- 网页入口 URL 未带 `?quality=` 或值为空/非法时回退默认高画质 2 档（渲染 2560×1440、像素比 2），修复此前 `Number(null)=0` 被误判为 0 档低画质导致画面模糊的问题；显式 0–3 档保持原行为。

## 构建桌面 0.6.0 Windows 安装包

要求本机具备 electron/electron-builder 依赖缓存与 NSIS；后端先 `mvn clean package` 后把 Jar 放入 `desktop/runtime/`（或运行桌面 `npm run runtime` 脚本按 `desktop/scripts/build-runtime.mjs` 说明生成内嵌运行时）：

```powershell
cd backend
mvn -o clean package
cd ..\desktop
copy ..\backend\target\snowrush-backend-0.1.0.jar runtime\
npm run sync-game
$env:ELECTRON_BUILDER_OFFLINE="true"
npx electron-builder --win nsis --x64 --config electron-builder.yml
```

安装包不绑定 MySQL；桌面房主模式默认使用内嵌 H2 文件库和内置 JRE。未配置代码签名证书，SmartScreen 提示属预期行为，请核对随包 `.sha256`。

## 安全与密钥说明

- 本源码包已剔除 `keystore.p12`、TLS 私钥 PEM、`jwt.secret`、本地 H2 数据库、构建目录与 `node_modules` 链接。仅保留公开根证书 `snowrush-local-ca.crt`。
- 正式局域网 HTTPS/WSS 前运行 `scripts/acceptance/generate-dev-keystore.ps1` 生成你自己的证书，并通过环境变量设置 `JWT_SECRET`（≥32 字节）和 `DB_PASSWORD`（≥12 位）。
- 支付为 `MOCK_SANDBOX` 模拟沙箱，不产生真实扣款；支付成功会在 `user_skin` 解锁对应飞船且 `price_paid=0`（不扣成就星）。

## 已知边界（诚实申报）

- 未租公网服务器，上线加分 0；安装包网盘/Release 链接不等于系统公网上线。
- 真实用户反馈截图去重后 16 位非作者账号（<20），不虚构凑数。
- 真机 DeviceMotion 三轴采集有 798/798 fresh 样本证据，但本次审计样本左右转向输出与 PC 配对未闭环；不把它写成完整实机转向通过。
- 桌面端内嵌管理控制台仅本机 `127.0.0.1` 可访问，不提供远程管理；打包版管理员登录与控制台 E2E 22/22 通过，默认 `admin123` 必须在答辩前修改。
- 第三方许可详见 `docs/third-party-notices.md`（HexGL 部分文件 CC BY-NC 3.0 非商业限制；Bootstrap 5.3.3 CSS 本地化为 MIT）。
