/**
 * 局域网快速冒烟：连 1 个大屏 + 10 个手柄，自动开始 5v5，确认能看到两块棋盘，
 * 然后清空座位退出。需要先启动服务（npm start 或 node dist/server/index.js）。
 *
 *   node scripts/smoke-ws.mjs
 */
import WebSocket from "ws";

const URL = process.env.SMOKE_URL ?? "ws://127.0.0.1:3001/ws";
const HTTP_URL = process.env.SMOKE_HTTP ?? "http://127.0.0.1:3001";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "yyy";
const TEAM_SIZE = Number(process.env.TEAM_SIZE ?? 5);
const PLAYERS = TEAM_SIZE * 2;
const BOARD_WIDTH = TEAM_SIZE * 4;
const players = [];
let display;
let started = false;
let seenPlaying = false;

const login = await fetch(`${HTTP_URL}/api/admin/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: ADMIN_PASSWORD }),
}).then((res) => res.json());
if (!login.token) {
  console.error(`✗ 管理员登录失败：${login.error ?? "未知错误"}`);
  process.exit(1);
}
const adminToken = login.token;

const timeout = setTimeout(() => {
  console.error(`✗ 超时：没有在 15 秒内走完 ${TEAM_SIZE}v${TEAM_SIZE} 的 加入→开始→playing`);
  process.exit(1);
}, 15_000);

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    ws.on("open", () => resolve(ws));
    ws.on("error", reject);
  });
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function finish() {
  clearTimeout(timeout);
  console.log(`✓ ${PLAYERS} 人入座、主持人开始、playing 快照收到，棋盘数据正常`);
  send(display, { type: "clear-seats" });
  for (const p of players) p.ws.close();
  display.close();
  setTimeout(() => process.exit(0), 250);
}

display = await connect();
send(display, { type: "join", role: "display", adminToken });
display.on("message", (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.type !== "snapshot") return;
  const snap = msg.snapshot;

  if (
    snap.phase === "lobby" &&
    snap.teams[0].players.length === TEAM_SIZE &&
    snap.teams[1].players.length === TEAM_SIZE &&
    snap.canStart &&
    !started
  ) {
    started = true;
    console.log(`✓ 大厅 ${TEAM_SIZE}v${TEAM_SIZE} 到齐且全部准备，canStart=true，发送开始`);
    send(display, { type: "start" });
    return;
  }

  if (snap.phase === "countdown") {
    console.log(`  …倒计时 ${snap.countdown}`);
    return;
  }

  if (snap.phase === "playing" && !seenPlaying) {
    seenPlaying = true;
    const active0 = snap.teams[0].active?.length ?? 0;
    const active1 = snap.teams[1].active?.length ?? 0;
    const boardOk =
      snap.teams[0].board?.length === BOARD_WIDTH * 20 &&
      snap.teams[1].board?.length === BOARD_WIDTH * 20;
    console.log(
      `✓ playing：teamSize=${snap.teamSize} width=${snap.boardWidth} 活动方块=${active0}/${active1} 棋盘=${boardOk}`
    );
    if (active0 !== TEAM_SIZE || active1 !== TEAM_SIZE || !boardOk) {
      clearTimeout(timeout);
      console.error("✗ playing 快照不符合预期");
      process.exit(1);
    }
    for (const p of players) {
      send(p.ws, { type: "input", dir: -1 });
      setTimeout(() => send(p.ws, { type: "input", dir: 0 }), 120);
      send(p.ws, { type: "rotate" });
    }
    setTimeout(finish, 1200);
  }
});

// 先清空上次遗留的座位，保证从 0 开始。
await new Promise((resolve) => setTimeout(resolve, 200));
send(display, { type: "clear-seats" });
await new Promise((resolve) => setTimeout(resolve, 200));

for (let i = 0; i < PLAYERS; i++) {
  const ws = await connect();
  const entry = { ws };
  players.push(entry);
  send(ws, { type: "join", role: "player" });
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === "welcome") {
      send(ws, { type: "ready", name: `P${i + 1}` });
    }
    if (msg.type === "error") {
      clearTimeout(timeout);
      console.error(`✗ 第 ${i + 1} 个手柄加入失败：${msg.message}`);
      process.exit(1);
    }
  });
}
