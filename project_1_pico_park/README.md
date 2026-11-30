# Pico Park 年会协作版

类似 **PICO PARK** 的 5 人合作横版闯关：大屏展示游戏状态，手机浏览器扫码/链接进入三键手柄（左移、右移、跳跃）。

## 玩法简述

| 页面 | 地址 |
|------|------|
| 大屏 | `/display/` 或 `/` |
| 手柄 | `/controller/?room=annual2026` |

- 凑齐 **5 人**（可通过环境变量 `MIN_PLAYERS` 调整）自动 3 秒倒计时开局。
- 一局连闯 **6 个单屏关卡**，每关过后自动进入下一关：

  | 关 | 名称 | 玩法 | 最少人数 |
  |----|------|------|----------|
  | 1 | 双子机关 | 两人各踩住一块踏板 ① ②，大门打开（教程关） | 2 |
  | 2 | 独木桥 | 浮桩只站得下一个人，要排队一个一个跳过去 | 2 |
  | 3 | 叠罗汉 | 叠三层，把一个人送上高台踩踏板开门 | 3 |
  | 4 | 守门人 | 两人叠起来按住高处按钮、一人踩住踏板，门才开（松开就关）；其他人过门后踩下 ③ 把门锁住 | 4 |
  | 5 | 四方机关 | 四块踏板同时踩住，其中两块要踩着队友的头才上得去 | 4 |
  | 6 | 登顶旗杆 | 叠罗汉走过旗杆，旗子升到几层，每个人就得多少分：100 / 400 / 800 / 2000 / 5000；升到顶才算完成挑战 | 2 |

- **计分**：每个玩家单独计分，六关累计。

  | 得分 | 分值 | 给谁 |
  |------|------|------|
  | 触发机关 | +10 | 机关生效（门打开或锁定）那一刻踩着它的人；每个机关每关只算一次 |
  | 完成挑战 | +100 | 在场的每个人 |
  | 时间奖励 | 每关限时 5 分钟，完成时剩余秒数每 3 秒 +1（最多 +100） | 在场的每个人 |
  | 旗杆（第 6 关） | 见上表 | 在场的每个人 |

  5 分钟用完或被主持人跳过的关卡没有过关分和时间奖励，游戏照常进入下一关。
- **排名**：大屏侧栏和手柄上实时显示每个人的得分和名次；第 6 关结束后大屏显示最终排名（同分并列）。成绩不保存，换下一组之前请主持人自行记下。
- 大屏上的主持人按钮：**满员提前开始**、**跳过本关**（队伍卡住或人数不够这一关时用；最终关上等于立刻结算）、**重新开始**（回到大厅，从第 1 关重来，得分清零）。任何打开大屏页的人都能点这些按钮，现场请只在主持人的电脑上打开 `/display/`。
- 角色之间有碰撞体积：互相挡路、不能推动对方，但可以跳到队友头上；被踩着的人走动时会带着头上的人一起走，头上有人时跳不起来。
- 手柄逻辑：**左移 \| 右移** 互斥（都按着时后按的生效），**跳跃** 与之独立，可组合使用。
- 手柄页是纯输入设备：打开即自动入座，无需输入昵称，只显示「你是 小红」、自己的得分和名次、三个按键，游戏画面统一看大屏。
- 角色按入座顺序分配：**小红、小蓝、小黄、小绿、小白**（名单在 `src/shared/types.ts` 的 `PLAYER_ROSTER`，第 6 个是小黑）。有人离开后，新玩家补上空出的角色。

玩法规则、物理数值、关卡元素、计分细则、六个关卡的设计和新关卡的设计清单见 [docs/设计文档.md](docs/设计文档.md)。

改了关卡、分值或物理参数后，用 `npm run verify:levels` 让脚本把每一关实际走一遍、把计分规则核对一遍（没装 Node 时的 Docker 用法见设计文档附录 A）。

## 本地开发

```bash
cd project_1_pico_park
npm install
npm run dev
```

- 大屏：<http://localhost:5173/display/>（Vite 代理 WebSocket 到 3000）
- 后端单独：<http://localhost:3000>

生产构建：

```bash
npm run build
npm start
```

## Docker 部署

```bash
cd project_1_pico_park
docker compose up --build
```

浏览器打开 <http://localhost:3000/display/> 。部署到公网时请将 `docker-compose.yml` 中的 `PUBLIC_URL` 改为实际域名（含 `https://`），以便二维码与分享链接正确。

## 故障排查（你遇到的两种情况）

### 1. `zsh: command not found: npm`

本机未安装 **Node.js**，Docker 构建虽然会在容器里装 npm，但本地想直接 `npm run dev` 需要先装 Node **20+**：

- 官网安装包：<https://nodejs.org/>（选 LTS）
- 或用 [fnm](https://github.com/Schniz/fnm)（macOS 常用）：

```bash
curl -fsSL https://fnm.vercel.app/install | bash
# 重开终端后：
fnm install 20
fnm use 20
node -v && npm -v
```

装好后**不依赖 Docker** 也可运行：

```bash
cd project_1_pico_park
npm install
npm run build
npm start
# 打开 http://localhost:3000/display/
```

### 2. `failed to resolve ... node:20-alpine` / `connection refused`（拉不到 Docker Hub）

多为网络无法访问 `registry-1.docker.io`。任选一种方式：

**方式 A：构建时用国内镜像（推荐）**

```bash
cd project_1_pico_park
cp env.example .env
# 默认 env.example 已写好国内 Node 镜像地址
docker compose up --build
```

或一行命令：

```bash
NODE_IMAGE=docker.m.daocloud.io/library/node:20-alpine docker compose up --build
```

**方式 B：Docker Desktop 配置镜像加速**

「Settings → Docker Engine」在 JSON 里增加 `registry-mirrors`（可用你公司/云厂商提供的地址），Apply 后重试 `docker compose up --build`。

**方式 C：跳过 Docker**

按上文安装 Node 后执行 `npm install && npm run build && npm start` 即可游玩。

## 环境变量

| 变量 | 说明 | 默认 |
|------|------|------|
| `PORT` | 服务端口 | `3000` |
| `ROOM_ID` | 房间标识 | `annual2026` |
| `MIN_PLAYERS` | 开局最少人数 | `5` |
| `PUBLIC_URL` | 对外访问根 URL | 自动从请求推断 |

## 技术栈

- Node.js + Express + `ws`（服务端权威物理与房间状态）
- Vite + TypeScript（大屏与手柄 UI）
- Canvas 2D 渲染