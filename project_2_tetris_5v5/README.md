# 5v5～10v10 俄罗斯方块 · 年会版

两块共享棋盘，A/B 两队各 5～10 人，手机扫码当手柄，大屏看比赛。

- **队伍没有颜色，只有 A队 / B队 两个名字**；新玩家扫码后随机进入 A/B（优先补人少的一队，人数相同时随机，保证人数差不超过 1）。
- 每人一种颜色，**A/B 两队可以有同名同色的小红**；手柄顶部用 A/B 队伍 pill + 色块告诉你「你是 A队 · 小红」，页面主色跟玩家颜色走。
- 每队棋盘宽 `N × 3 + (N − 1)` 列（5v5 = 19，10v10 = 39），高 20 行；车道之间空 1 格，空格可以走、可以放块。
- 只有 6 种能放进 3×3 的方块（没有 I）；只有 **左移 / 右移 / 旋转** 三个键。
- 任意一整行填满就消行；一局 2:30；**任意一个人出生格被顶满，全队立即输**；时间到按团队总分决胜，同分加时 30 秒。
- **计分：每消一行全队每人 +100，触发消除的玩家再 +10；结束后按个人得分倒排。**

| 页面 | 地址 |
|---|---|
| 大屏（主持人用） | `/display/` 或 `/` |
| 手机手柄 | `/controller/?room=tetris2026` |

![5v5 示例](docs/screenshots/playing-5v5.png)

## 规则速查

| 项 | 规则 |
|---|---|
| 人数 | 每队 5～10 人；A/B 随机分配（人数差 ≤1），两队人数相同才能开始 |
| 棋盘 | 每人 3 格宽 + 1 格隔离带，20 行 |
| 方块 | O / T / S / Z / J / L，6-bag，1 个 next |
| 操作 | ← / → / ↻，没有软降、硬降、Hold |
| 消行 | 任意一整行（含隔离带）填满 |
| 分值 | 每消一行：本队每人 +100，触发者再 +10；多行按行数累加 |
| 排名 | 游戏结束后按个人得分倒排；同分并列同名次 |
| 胜负 | 任意一人卡住立即输；2:30 到比分高者胜；同分加时先消一行胜 |
| 掉线 | 移除当前方块、车道暂停；凭 token 回来继续，不直接判负 |

## 本地开发

```bash
cd project_2_tetris_5v5
npm install
npm run dev
```

- 大屏：<http://localhost:5174/display/>
- 手柄：<http://localhost:5174/controller/?room=tetris2026>
- 后端：<http://localhost:3001>

一个人想快速试玩：

```bash
# macOS / Linux
MIN_TEAM_SIZE=1 npm run dev
# Windows PowerShell
$env:MIN_TEAM_SIZE="1"; npm run dev
```

然后在大屏点「开始比赛（1v1）」，用两个浏览器标签打开手柄链接即可。

### 多标签 / 多手机测试

- 手柄的座位 token 存在 **sessionStorage**：**新标签页 = 新玩家**；**比赛中同一标签页刷新 = 重连原座位**（大厅里刷新会重新入座，座位可能变）。
- 5v5 需要 10 个新标签页（或 10 台手机）；1v1 用 `MIN_TEAM_SIZE=1` + 2 个新标签页。
- 不要用“复制标签页”（部分浏览器会连 sessionStorage 一起复制，导致两个标签算同一个座位）；直接新开标签页粘贴地址。
- 改动前已经打开的手柄/大屏页面会缓存旧 JS/CSS，先 **Ctrl+F5** 刷新。

生产构建 / 启动：

```bash
npm run build
npm start
# 浏览器打开 http://localhost:3001/display/
```

## Docker 部署

```bash
cd project_2_tetris_5v5
cp env.example .env
docker compose up --build
```

浏览器打开 <http://localhost:3001/display/>。部署到公网时用环境变量设置实际访问地址（二维码和手柄链接才会正确）：

```bash
# PowerShell
$env:PUBLIC_URL="http://10.136.52.218:3001"; docker compose up -d
# macOS / Linux
PUBLIC_URL=http://10.136.52.218:3001 docker compose up -d
```

### Docker 快速 1v1 试玩

不用重建镜像，只改容器环境变量：

```bash
# PowerShell
$env:MIN_TEAM_SIZE="1"; docker compose up -d
# macOS / Linux
MIN_TEAM_SIZE=1 docker compose up -d
```

然后打开大屏，再开 **2 个新的**手柄标签页（或 2 台手机），大屏会显示「开始比赛（1v1）」。

正式 5v5 前恢复：

```bash
$env:MIN_TEAM_SIZE="5"; docker compose up -d
```

## 主持人操作

| 阶段 | 按钮 | 作用 |
|---|---|---|
| 大厅 | 开始比赛 | 两队人数相同、且每队达到最少人数（默认 5）时可用 |
| 大厅 | 清空座位 | 把当前座位全部清掉，让下一组扫码 |
| 结算 | 再来一局 | 原班人马再打一局 |
| 结算 | 换一批 | 清空座位，下一组扫码 |

大屏按钮没有权限控制，现场请只在主持人电脑上打开 `/display/`，不要把大屏地址发给玩家。

## 环境变量

| 变量 | 说明 | 默认 |
|---|---|---|
| `PORT` | 服务端口 | `3001` |
| `ROOM_ID` | 房间标识 | `tetris2026` |
| `MIN_TEAM_SIZE` | 每队最少人数；本地试玩可设 `1` | `5` |
| `MAX_TEAM_SIZE` | 每队最多人数 | `10` |
| `PUBLIC_URL` | 对外访问根 URL | 从请求推断 |

## 验证

```bash
npm run verify:match    # 24 项无头规则检查
npm run build && npm start
# 另开终端：
npm run smoke           # 1 大屏 + 10 手柄，自动 5v5 冒烟
# Windows PowerShell：$env:TEAM_SIZE="10"; npm run smoke
# macOS / Linux：TEAM_SIZE=10 npm run smoke
# 1 大屏 + 20 手柄，自动 10v10 冒烟
```

- `scripts/verify-match.ts`：方块/棋盘/碰撞/消行/顶穿/加时/5v5/10v10/快照。
- `scripts/smoke-ws.mjs`：真实 WebSocket 流程，确认 10 或 20 人入座、开始、两块棋盘同时在场。
- 开发时如果 Vite/tsx 的 esbuild 服务被沙箱拦截（`spawn EPERM`），直接 `npm run build && npm start`，生产构建走 esbuild CLI，不依赖 Vite 的服务。

## 结构

- Node.js + Express + `ws`（服务端权威 60Hz 模拟）
- Vite + TypeScript（开发）；esbuild CLI + `tsc`（生产构建）
- Canvas 2D 大屏渲染；手机手柄纯 DOM
- 大屏快照 30Hz，手柄快照 10Hz 且不带棋盘，降低 4G 流量

规则细节、颜色名单、画面约定和限制见 [docs/设计文档.md](docs/设计文档.md)。
