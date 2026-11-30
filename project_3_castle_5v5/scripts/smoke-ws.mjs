/**
 * 局域网快速冒烟：连 1 个大屏 + 10 个手柄，自动开始 5v5，确认能看到两块棋盘，
 * 发送直落，再确认棋盘上真的有砖块，然后清空座位退出。
 * 需要先启动服务（npm start 或 node dist/server/index.js）。
 *
 *   node scripts/smoke-ws.mjs
 */
import WebSocket from "ws";

const URL = process.env.SMOKE_URL ?? "ws://127.0.0.1:3002/ws";
const TEAM_SIZE = Number(process.env.TEAM_SIZE ?? 5);
const PLAYERS = TEAM_SIZE * 2;
const BOARD_WIDTH = 23;
const BOARD_HEIGHT = 26;
/** 5v5 至少 10 格；1v1 两块砖至少 2 格。 */
const MIN_CELLS = Math.max(2, TEAM_SIZE * 2);
const players = [];
let display;
let started = false;
let seenPlaying = false;
let dropped = false;
let dropSent = false;

const timeout = setTimeout(() => {
  console.error(`✗ 超时：没有在 20 秒内走完 ${TEAM_SIZE}v${TEAM_SIZE} 的 加入→开始→playing→落砖`);
  process.exit(1);
}, 20_000);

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

function finish(message) {
  clearTimeout(timeout);
  console.log(`✓ ${message}`);
  send(display, { type: "clear-seats" });
  for (const p of players) p.ws.close();
  display.close();
  setTimeout(() => process.exit(0), 250);
}

display = await connect();
send(display, { type: "join", role: "display" });
display.on("message", (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.type !== "snapshot") return;
  const snap = msg.snapshot;

  if (
    snap.phase === "lobby" &&
    snap.teams[0].players.length === TEAM_SIZE &&
    snap.teams[1].players.length === TEAM_SIZE &&
    !started
  ) {
    started = true;
    console.log(`✓ 大厅 ${TEAM_SIZE}v${TEAM_SIZE} 到齐，canStart=${snap.canStart}，发送开始`);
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
      snap.teams[0].board?.length === BOARD_WIDTH * BOARD_HEIGHT &&
      snap.teams[1].board?.length === BOARD_WIDTH * BOARD_HEIGHT;
    console.log(
      `✓ playing：teamSize=${snap.teamSize} ${snap.boardWidth}×${snap.boardHeight} 活动砖块=${active0}/${active1} 棋盘=${boardOk}`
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
    setTimeout(() => {
      dropSent = true;
      for (const p of players) send(p.ws, { type: "drop" });
    }, 500);
    setTimeout(() => {
      if (!dropped) {
        clearTimeout(timeout);
        console.error("✗ 直落后没有收到足够多的砖块快照");
        process.exit(1);
      }
    }, 4000);
    return;
  }

  if (snap.phase === "playing" && seenPlaying && dropSent && !dropped) {
    const cells =
      (snap.teams[0].board?.filter(Boolean).length ?? 0) +
      (snap.teams[1].board?.filter(Boolean).length ?? 0);
    if (cells >= MIN_CELLS) {
      dropped = true;
      finish(`${PLAYERS} 人入座、开始、两块棋盘在场，直落后棋盘有 ${cells} 个砖块格`);
    }
  }
});

for (let i = 0; i < PLAYERS; i++) {
  const ws = await connect();
  const entry = { ws };
  players.push(entry);
  send(ws, { type: "join", role: "player" });
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === "error") {
      clearTimeout(timeout);
      console.error(`✗ 第 ${i + 1} 个手柄加入失败：${msg.message}`);
      process.exit(1);
    }
  });
}
