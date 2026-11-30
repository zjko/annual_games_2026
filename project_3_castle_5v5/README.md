# 5v5 堆城堡 · 年会版

![playing-demo](docs/screenshots/playing-demo.png)

两块共享棋盘，A/B 两队各 5 人，手机扫码当手柄，大屏看两座城堡同时长高。

- **不再消行**：棋盘上叠着一张固定的城堡蓝图（296 格，没有地面）。砖块落在蓝图内就是城堡，落在蓝图外就是废料，永久留在棋盘上。
- **先封顶者胜**：2:30 内把城堡堆到 100% 的队伍立即获胜；时间到按完整度决胜，完整度相同看废料更少；仍相同进入 30 秒加时，先补上一块城堡砖者胜。
- **5 种可旋转砖块**：单砖 / 角砖 / 竖砖 / 方砖 / 斜砖。
- **4 个操作**：左移 / 右移 / 旋转 / 落下。加「落下」是因为没有消行后砖块要落很深，直落才能让 2:30 的节奏跑起来。
- 队伍没有颜色，只有 A队 / B队 两个名字；每人一种颜色，A/B 两队可以有同名同色的小红。地图材质（石墙/蓝屋顶/金顶）和玩家色底条同时显示，既像城堡又能看出是谁砌的。

| 页面 | 地址 |
|---|---|
| 大屏（主持人用） | `/display/` 或 `/` |
| 手机手柄 | `/controller/?room=castle2026` |
| 静态预览（不连服务器） | `/display/?demo=1` |

目标蓝图：

![castle-blueprint](docs/screenshots/castle-blueprint.png)

## 规则速查

| 项 | 规则 |
|---|---|
| 人数 | 每队 5 人；A/B 随机分配（人数差 ≤1），两队人数相同才能开始 |
| 棋盘 | 23 × 26；城堡占 x=1..21、y=8..25，共 21 × 18 格 |
| 目标 | 296 个城堡格；五座塔 + 四段城墙，左右对称，没有悬空格 |
| 砖块 | 单砖 1 格 / 角砖 3 格 / 竖砖 3 格 / 方砖 4 格 / 斜砖 3 格；5-bag |
| 操作 | ← / → / ↻ / ⤓（直落） |
| 城堡格 | 落在蓝图内：算完整度，格子变成石墙/屋顶/金顶 |
| 废料 | 落在蓝图外：不算完整度，灰色砖块永久保留，可能堵住出生吊塔 |
| 出生 | 5 台吊塔在列 2 / 6 / 11 / 16 / 20；每队共享一块棋盘 |
| 消行 | **没有消行**；填满一行也不会消失 |
| 被堵 | 出生格被挡 4 秒 → 该玩家本局不再出新砖，但不直接判负 |
| 胜负 | 100% 封顶立即获胜；时间到比完整度；完整度相同比废料；仍相同进 30 秒加时 |
| 掉线 | 移除当前砖块；凭 token 回来继续，不直接判负 |

## 砖块

用户给的草图里 `+` 是实心、`*` 是空；归一化后就是这 5 种，全部能放进 3×3：

| 砖块 | 草图 | 归一化 | 格数 |
|---|---|---|---|
| 单砖块 | `***`<br>`***`<br>`+**` | 1×1 | 1 |
| 角砖块 | `***`<br>`+**`<br>`++*` | L 形 | 3 |
| 竖砖块 | `*+*`<br>`*+*`<br>`*+*` | 竖 3（转 90° 变横 3） | 3 |
| 方砖块 | `***`<br>`++*`<br>`++*` | 2×2 | 4 |
| 斜砖块 | `+**`<br>`*+*`<br>`**+` | 对角线 3（转 90° 变另一条） | 3 |

单砖和方砖旋转外观不变，但仍按一次旋转计操作数。

## 计分与颁奖

游戏进行中显示 **团队完整度 %**、正确砖块、废料砖块、落砖精准度，不在中途弹个人分。

最终结算是 **A/B 两队颁奖榜**：获胜队在上、失败队在下；每队所有成员排成一行，**首席建筑师放在队伍最中间**，带金色边框、金色「首席建筑师」和 ★。

| 称号 | 给谁 | 统计口径 |
|---|---|---|
| **首席建筑师**（金色） | 每队填上城堡格最多的人 | `correctCells` |
| **完美砖匠** | 整块都落在蓝图内最多的人 | `perfectBricks` |
| **塔尖大师** | 屋顶/金顶格填得最多的人 | `roofCells` |
| **快手大师** | 移动 + 旋转最多的人 | `operations` |
| **关键拼图** | 剩下的人 | 5v5 第 5 人 |

一人一个，优先级：`首席建筑师 → 完美砖匠 → 塔尖大师 → 快手大师 → 关键拼图`。一人多项第一时拿优先级高的，后面的顺延。

## 本地开发

```bash
cd project_3_castle_5v5
npm install
npm run dev
```

- 大屏：<http://localhost:5175/display/>
- 手柄：<http://localhost:5175/controller/?room=castle2026>
- 后端：<http://localhost:3002>

一个人想快速试玩：

```bash
# macOS / Linux
MIN_TEAM_SIZE=1 npm run dev
# Windows PowerShell
$env:MIN_TEAM_SIZE="1"; npm run dev
```

然后在大屏点「开始建造（1v1）」，用两个浏览器标签打开手柄链接即可。

### 多标签 / 多手机测试

- 手柄的座位 token 存在 **sessionStorage**：**新标签页 = 新玩家**；**比赛中同一标签页刷新 = 重连原座位**（大厅里刷新会重新入座，座位可能变）。
- 5v5 需要 10 个新标签页（或 10 台手机）；1v1 用 `MIN_TEAM_SIZE=1` + 2 个新标签页。
- 不要用“复制标签页”（部分浏览器会连 sessionStorage 一起复制，导致两个标签算同一个座位）；直接新开标签页粘贴地址。
- 改动前已经打开的手柄/大屏页面会缓存旧 JS/CSS，先 **Ctrl+F5** 刷新。

生产构建 / 启动：

```bash
npm run build
npm start
# 浏览器打开 http://localhost:3002/display/
```

## Docker 部署

```bash
cd project_3_castle_5v5
cp env.example .env
docker compose up --build
```

浏览器打开 <http://localhost:3002/display/>。部署到公网时用环境变量设置实际访问地址（二维码和手柄链接才会正确）：

```bash
# PowerShell
$env:PUBLIC_URL="http://10.136.52.218:3002"; docker compose up -d
# macOS / Linux
PUBLIC_URL=http://10.136.52.218:3002 docker compose up -d
```

### Docker 快速 1v1 试玩

```bash
# PowerShell
$env:MIN_TEAM_SIZE="1"; docker compose up -d
# macOS / Linux
MIN_TEAM_SIZE=1 docker compose up -d
```

正式 5v5 前恢复：

```bash
$env:MIN_TEAM_SIZE="5"; docker compose up -d
```

## 主持人操作

| 阶段 | 按钮 | 作用 |
|---|---|---|
| 大厅 | 开始建造 | 两队人数相同、且每队达到最少人数（默认 5）时可用 |
| 大厅 | 清空座位 | 把当前座位全部清掉，让下一组扫码 |
| 结算 | 再来一局 | 原班人马再打一局 |
| 结算 | 换一批 | 清空座位，下一组扫码 |

大屏按钮没有权限控制，现场请只在主持人电脑上打开 `/display/`，不要把大屏地址发给玩家。

## 环境变量

| 变量 | 说明 | 默认 |
|---|---|---|
| `PORT` | 服务端口 | `3002` |
| `ROOM_ID` | 房间标识 | `castle2026` |
| `MIN_TEAM_SIZE` | 每队最少人数；本地试玩可设 `1` | `5` |
| `MAX_TEAM_SIZE` | 每队最多人数 | `5` |
| `PUBLIC_URL` | 对外访问根 URL | 从请求推断 |

## 验证

```bash
npm run verify:castle    # 37 项无头规则检查
npm run verify:render    # 用假 Canvas 跑一遍大屏渲染，防止运行时报错
npm run build && npm start
# 另开终端：
npm run smoke            # 1 大屏 + 10 手柄，自动 5v5 冒烟并直落
```

- `scripts/verify-castle.ts`：砖块/蓝图/对称/承重/出生列/碰撞/直落/计分/废料/不消行/封顶/时间/加时/被堵/称号/快照。
- `scripts/render-smoke.ts`：不依赖浏览器，确认 `drawScene` 在 playing/lobby/countdown/result 快照下都能画完。
- `scripts/smoke-ws.mjs`：真实 WebSocket 流程，确认 10 人入座、开始、两块棋盘在场、直落后棋盘有砖块。
- 开发时如果 Vite/tsx 的 esbuild 服务被沙箱拦截（`spawn EPERM`），直接 `npm run build && npm start`；生产构建走 esbuild CLI，不依赖 Vite 的服务。

## 结构

- Node.js + Express + `ws`（服务端权威 60Hz 模拟）
- Vite + TypeScript（开发）；esbuild CLI + `tsc`（生产构建）
- Canvas 2D 大屏渲染；手机手柄纯 DOM
- 大屏快照 30Hz，手柄快照 10Hz 且不带棋盘/下落块/飘字，降低 4G 流量
- `?demo=1` 是大屏视觉调试模式：不连服务器，直接画一局半成品城堡，用于截图和设计评审

规则细节、蓝图坐标、数值和边界情况见 [docs/设计文档.md](docs/设计文档.md)。
