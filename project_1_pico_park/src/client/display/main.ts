import { LEVELS } from "../../shared/levels.js";
import type { GameSnapshot } from "../../shared/types.js";
import { drawGame } from "../shared/render.js";
import { GameSocket } from "../shared/ws.js";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const statusLine = document.getElementById("status-line")!;
const playerList = document.getElementById("player-list")!;
const playerCount = document.getElementById("player-count")!;
const playersTitle = document.getElementById("players-title")!;
const lobbyTip = document.getElementById("lobby-tip")!;
const rulesTitle = document.getElementById("rules-title")!;
const rulesList = document.getElementById("rules-list")!;
const roomIdEl = document.getElementById("room-id")!;
const joinLink = document.getElementById("join-link") as HTMLAnchorElement;
const qrImg = document.getElementById("qr") as HTMLImageElement;

const socket = new GameSocket();

// 握手必须等连接建立后再发；断线重连后也会重新登记为大屏
socket.onOpen(() => {
  socket.send({ type: "join", role: "display" });
});

socket.onClose(() => {
  statusLine.textContent = "与服务器的连接已断开，正在重连…";
});

socket.onMessage((msg) => {
  if (msg.type === "welcome") {
    joinLink.href = msg.joinUrl;
    joinLink.textContent = msg.joinUrl;
  }
  if (msg.type === "snapshot") {
    renderSnapshot(msg.snapshot);
  }
});

document.getElementById("btn-start")?.addEventListener("click", () => {
  socket.send({ type: "start" });
});

document.getElementById("btn-reset")?.addEventListener("click", () => {
  socket.send({ type: "reset" });
});

// 队伍卡住、或者中途有人离开导致人数不够时，主持人用它直接进下一关
document.getElementById("btn-skip")?.addEventListener("click", () => {
  socket.send({ type: "skip" });
});

socket.connect();

async function loadQr(): Promise<void> {
  qrImg.src = `/api/qrcode?t=${Date.now()}`;
  try {
    const res = await fetch("/api/join-url");
    const data = (await res.json()) as { url: string; roomId: string };
    joinLink.href = data.url;
    joinLink.textContent = data.url;
    roomIdEl.textContent = data.roomId;
  } catch {
    /* ignore */
  }
}

loadQr();

let lastSnap: GameSnapshot | null = null;

function renderSnapshot(snap: GameSnapshot): void {
  lastSnap = snap;
  statusLine.textContent = snap.message;
  roomIdEl.textContent = snap.roomId;
  playerCount.textContent = `${snap.players.length}/${snap.maxPlayers}`;

  renderPlayers(snap);

  const need = snap.minPlayers - snap.players.length;
  if (snap.phase === "lobby") {
    lobbyTip.textContent =
      need > 0 ? `还需 ${need} 人加入（满 ${snap.minPlayers} 人自动开始）` : "人数已满，即将开始…";
  } else if (snap.phase === "victory") {
    lobbyTip.textContent = "闯关结束，以上是最终排名。点「重新开始」换下一组";
  } else if (snap.phase === "countdown") {
    lobbyTip.textContent = snap.message;
  } else {
    lobbyTip.textContent = `闯关中：第 ${snap.levelIndex + 1}/${snap.levelCount} 关`;
  }

  renderRules(snap);
  drawGame(ctx, snap);
}

/**
 * 侧栏的成员列表。
 * 大厅里按座位显示（空位写「等待扫码」）；开局后变成排行榜：按得分排好，显示名次和分数。
 * 快照每秒来 60 次，内容没变就不动 DOM。
 */
let shownPlayers = "";

function renderPlayers(snap: GameSnapshot): void {
  const inLobby = snap.phase === "lobby";
  const title = inLobby ? "小队成员" : snap.phase === "victory" ? "最终排名" : "实时排名";
  const key = inLobby
    ? `${title}|${snap.maxPlayers}|${snap.players.map((p) => `${p.slot}:${p.name}:${p.color}`).join(",")}`
    : `${title}|${snap.ranking.map((r) => `${r.rank}:${r.name}:${r.color}:${r.score}`).join(",")}`;
  if (key === shownPlayers) return;
  shownPlayers = key;

  playersTitle.textContent = title;

  const row = (color: string, name: string, rank?: number, score?: number): HTMLLIElement => {
    const li = document.createElement("li");
    if (rank !== undefined) {
      const rankEl = document.createElement("span");
      rankEl.className = rank === 1 ? "player-rank first" : "player-rank";
      rankEl.textContent = String(rank);
      li.append(rankEl);
    }
    const dot = document.createElement("span");
    dot.className = "player-dot";
    dot.style.background = color;
    const nameEl = document.createElement("span");
    nameEl.className = "player-name";
    nameEl.textContent = name;
    li.append(dot, nameEl);
    if (score !== undefined) {
      const scoreEl = document.createElement("span");
      scoreEl.className = "player-score";
      scoreEl.textContent = `${score} 分`;
      li.append(scoreEl);
    }
    return li;
  };

  if (!inLobby) {
    playerList.replaceChildren(...snap.ranking.map((r) => row(r.color, r.name, r.rank, r.score)));
    return;
  }
  playerList.replaceChildren(
    ...Array.from({ length: snap.maxPlayers }, (_, i) => {
      const p = snap.players.find((q) => q.slot === i);
      if (p) return row(p.color, p.name);
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = `空位 ${i + 1} · 等待扫码`;
      return li;
    })
  );
}

/** 侧栏「本关玩法」：只在换关时重建，避免每帧都改 DOM。 */
let shownLevel = -1;

function renderRules(snap: GameSnapshot): void {
  if (snap.levelIndex === shownLevel) return;
  shownLevel = snap.levelIndex;

  const def = LEVELS[snap.levelIndex];
  rulesTitle.textContent = `第 ${snap.levelIndex + 1}/${snap.levelCount} 关 · ${snap.level.name}`;
  rulesList.replaceChildren(
    ...(def?.tips ?? []).map((tip) => {
      const li = document.createElement("li");
      li.textContent = tip;
      return li;
    })
  );
}

function fitCanvas(): void {
  const rect = canvas.parentElement?.getBoundingClientRect();
  if (!rect) return;
  const w = Math.floor(rect.width - 32);
  const ratio = 1280 / 720;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${w / ratio}px`;
}

window.addEventListener("resize", fitCanvas);
fitCanvas();

setInterval(() => {
  if (lastSnap) drawGame(ctx, lastSnap);
}, 1000 / 30);