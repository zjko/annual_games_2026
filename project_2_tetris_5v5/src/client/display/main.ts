import type { GameSnapshot, PlayerState, TeamState } from "../../shared/types.js";
import { assignTitles, type PlayerWithTitle } from "../../shared/titles.js";
import { drawScene } from "./render.js";
import { GameSocket } from "../shared/ws.js";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

const lobbyEl = document.getElementById("lobby")!;
const resultEl = document.getElementById("result")!;
const resultTitle = document.getElementById("result-title")!;
const resultTeamsEl = document.getElementById("result-teams")!;
const btnResultEye = document.getElementById("result-eye") as HTMLButtonElement;
const koEl = document.getElementById("ko")!;
const finalFrameEl = document.getElementById("final-frame")!;
const KO_MS = 3000;
const btnStart = document.getElementById("btn-start") as HTMLButtonElement;
const btnAddBot = document.getElementById("btn-add-bot") as HTMLButtonElement;
const btnClear = document.getElementById("btn-clear") as HTMLButtonElement;
const btnRematch = document.getElementById("btn-rematch") as HTMLButtonElement;
const btnNew = document.getElementById("btn-new") as HTMLButtonElement;
const lobbyHint = document.getElementById("lobby-hint")!;
const roomIdEl = document.getElementById("room-id")!;
const joinLink = document.getElementById("join-link") as HTMLAnchorElement;
const qrImg = document.getElementById("qr") as HTMLImageElement;
const teamCols = [
  document.getElementById("team-0")!,
  document.getElementById("team-1")!,
];
const countEls = [
  document.getElementById("count-0")!,
  document.getElementById("count-1")!,
];
const teamNameEls = [
  document.getElementById("team-name-0")!,
  document.getElementById("team-name-1")!,
];
const seatGrids = [
  document.getElementById("seats-0")!,
  document.getElementById("seats-1")!,
];

const loginEl = document.getElementById("login")!;
const loginPassword = document.getElementById("login-password") as HTMLInputElement;
const loginBtn = document.getElementById("login-btn") as HTMLButtonElement;
const loginError = document.getElementById("login-error")!;
const btnReset = document.getElementById("btn-reset") as HTMLButtonElement;
const resetModal = document.getElementById("reset-modal")!;
const resetPassword = document.getElementById("reset-password") as HTMLInputElement;
const resetError = document.getElementById("reset-error")!;
const kickModal = document.getElementById("kick-modal")!;
const kickName = document.getElementById("kick-name")!;

const ADMIN_TOKEN_KEY = "tetris-display-admin-token";
let socket: GameSocket | null = null;
let lastSnap: GameSnapshot | null = null;
let welcomeJoinUrl = "";
let lastLobbyKey = "";
let lastResultKey = "";
let pendingKickId: string | null = null;
let koShownKey = "";
let koVisible = false;
let koTimer: ReturnType<typeof setTimeout> | null = null;
let finalFrameView = false;

function send(message: Parameters<GameSocket["send"]>[0]): void {
  socket?.send(message);
}

function startDisplay(token: string): void {
  const ws = new GameSocket();
  socket = ws;
  ws.onOpen(() => {
    ws.send({ type: "join", role: "display", adminToken: token });
  });
  ws.onMessage((msg) => {
    if (msg.type === "welcome") {
      welcomeJoinUrl = msg.joinUrl;
      joinLink.href = msg.joinUrl;
      joinLink.textContent = msg.joinUrl;
      return;
    }
    if (msg.type === "snapshot") {
      lastSnap = msg.snapshot;
      renderOverlays(msg.snapshot);
      return;
    }
    if (msg.type === "error") {
      if (msg.message.includes("管理员") || msg.message.includes("登录")) {
        sessionStorage.removeItem(ADMIN_TOKEN_KEY);
        showLogin(msg.message);
        return;
      }
      lobbyHint.textContent = msg.message;
      resetError.textContent = msg.message;
    }
  });
  ws.connect();
}

function showLogin(message = ""): void {
  loginEl.classList.remove("hidden");
  loginError.textContent = message;
  loginBtn.disabled = false;
}

async function doLogin(): Promise<void> {
  if (socket) return;
  loginBtn.disabled = true;
  loginError.textContent = "";
  try {
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: loginPassword.value }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      error?: string;
    };
    if (!res.ok || typeof data.token !== "string") {
      loginError.textContent = data.error ?? "登录失败";
      loginBtn.disabled = false;
      return;
    }
    sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
    loginEl.classList.add("hidden");
    startDisplay(data.token);
  } catch {
    loginError.textContent = "无法连接服务器";
    loginBtn.disabled = false;
  }
}

loginBtn.addEventListener("click", doLogin);
loginPassword.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    void doLogin();
  }
});

document.getElementById("btn-start")?.addEventListener("click", () => {
  send({ type: "start" });
});

btnAddBot.addEventListener("click", () => {
  send({ type: "add-bot" });
});

const clearSeats = (): void => {
  if (window.confirm("清空所有座位，让下一组扫码？")) {
    send({ type: "clear-seats" });
  }
};
document.getElementById("btn-clear")?.addEventListener("click", clearSeats);
document.getElementById("btn-new")?.addEventListener("click", clearSeats);

document.getElementById("btn-rematch")?.addEventListener("click", () => {
  send({ type: "start" });
});

btnReset.addEventListener("click", () => {
  resetPassword.value = "";
  resetError.textContent = "";
  resetModal.classList.remove("hidden");
  resetPassword.focus();
});
document.getElementById("reset-cancel")?.addEventListener("click", () => {
  resetModal.classList.add("hidden");
});
document.getElementById("reset-confirm")?.addEventListener("click", () => {
  resetError.textContent = "";
  send({ type: "reset", password: resetPassword.value });
  resetModal.classList.add("hidden");
});

document.getElementById("kick-cancel")?.addEventListener("click", () => {
  pendingKickId = null;
  kickModal.classList.add("hidden");
});
document.getElementById("kick-confirm")?.addEventListener("click", () => {
  if (pendingKickId) send({ type: "kick", playerId: pendingKickId });
  pendingKickId = null;
  kickModal.classList.add("hidden");
});

btnResultEye.addEventListener("click", (event) => {
  event.stopPropagation();
  showFinalFrame();
});

finalFrameEl.addEventListener("click", () => {
  hideFinalFrame();
  resultEl.classList.remove("hidden");
});

function showFinalFrame(): void {
  finalFrameView = true;
  resultEl.classList.add("hidden");
  finalFrameEl.classList.remove("hidden");
}

function hideFinalFrame(): void {
  finalFrameView = false;
  finalFrameEl.classList.add("hidden");
}

const savedToken = sessionStorage.getItem(ADMIN_TOKEN_KEY);
if (savedToken) {
  loginEl.classList.add("hidden");
  startDisplay(savedToken);
} else {
  showLogin();
}

/* ---------- 大厅 / 结算覆盖层 ---------- */

function renderOverlays(snap: GameSnapshot): void {
  const isLobby = snap.phase === "lobby";
  const isResult = snap.phase === "result";
  lobbyEl.classList.toggle("hidden", !isLobby);
  btnReset.hidden = !(snap.phase === "countdown" || snap.phase === "playing");

  if (isLobby) renderLobby(snap);
  if (isResult) {
    renderResult(snap);
    if (koShownKey !== lastResultKey) {
      koShownKey = lastResultKey;
      showKo();
    } else if (!koVisible && !finalFrameView) {
      resultEl.classList.remove("hidden");
    }
  } else {
    hideKo();
    hideFinalFrame();
    resultEl.classList.add("hidden");
    koShownKey = "";
  }
}

function showKo(): void {
  koVisible = true;
  finalFrameView = false;
  finalFrameEl.classList.add("hidden");
  resultEl.classList.add("hidden");
  koEl.classList.remove("hidden");
  if (koTimer) clearTimeout(koTimer);
  koTimer = setTimeout(() => {
    hideKo();
    resultEl.classList.remove("hidden");
  }, KO_MS);
}

function hideKo(): void {
  koVisible = false;
  koEl.classList.add("hidden");
  if (koTimer) {
    clearTimeout(koTimer);
    koTimer = null;
  }
}

function renderLobby(snap: GameSnapshot): void {
  roomIdEl.textContent = snap.roomId;

  const key = JSON.stringify({
    names: snap.teams.map((t) => t.name),
    teams: snap.teams.map((t) =>
      t.players.map((p) => [p.slot, p.name, p.color, p.connected, p.ready, p.isBot])
    ),
    closed: snap.teams.map((t) => t.closedSlots ?? []),
    bots: [snap.botsEnabled, snap.botCount],
    canStart: snap.canStart,
    message: snap.message,
  });
  if (key === lastLobbyKey) return;
  lastLobbyKey = key;

  const n = snap.teams[0].players.length;
  const equal = n === snap.teams[1].players.length;
  btnStart.disabled = !snap.canStart;
  btnStart.textContent =
    equal && n >= snap.minTeamSize && n <= snap.maxTeamSize
      ? `开始比赛（${n}v${n}）`
      : "开始比赛";
  btnAddBot.hidden = snap.botsEnabled !== true;
  const full =
    snap.teams[0].players.length >= snap.maxTeamSize &&
    snap.teams[1].players.length >= snap.maxTeamSize;
  btnAddBot.disabled = snap.botsEnabled !== true || full;
  btnAddBot.textContent =
    snap.botsEnabled === true
      ? `增加机器人（${snap.botCount ?? 0}）`
      : "增加机器人";
  lobbyHint.textContent = snap.message;

  for (let ti = 0; ti < 2; ti++) {
    const team = snap.teams[ti];
    teamCols[ti].dataset.team = String(ti);
    teamNameEls[ti].textContent = team.name;
    countEls[ti].textContent = `${team.players.length}/${snap.maxTeamSize}`;
    const seats: HTMLElement[] = [];
    for (let slot = 0; slot < snap.maxTeamSize; slot++) {
      const player = team.players.find((p) => p.slot === slot);
      if (player) {
        seats.push(seatEl(player, team));
      } else {
        seats.push(emptySeatEl(team, slot, (team.closedSlots ?? []).includes(slot)));
      }
    }
    seatGrids[ti].replaceChildren(...seats);
  }
}

function bindSeatDrop(el: HTMLElement, team: TeamState, slot: number): void {
  el.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  el.addEventListener("drop", (event) => {
    event.preventDefault();
    const playerId = event.dataTransfer?.getData("text/plain");
    if (playerId) send({ type: "move", playerId, team: team.id, slot });
  });
}

function seatEl(player: PlayerState, team: TeamState): HTMLElement {
  const el = document.createElement("div");
  el.className = player.ready ? "seat ready" : "seat";
  el.draggable = true;
  el.dataset.slot = String(player.slot);
  el.addEventListener("dragstart", (event) => {
    event.dataTransfer?.setData("text/plain", player.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  });
  bindSeatDrop(el, team, player.slot);

  const dot = document.createElement("span");
  dot.className = "dot";
  dot.style.background = player.color;
  const name = document.createElement("span");
  name.className = "pname";
  name.textContent = player.name;
  if (player.isBot) {
    const ai = document.createElement("span");
    ai.className = "ai";
    ai.textContent = "AI";
    name.append(ai);
  }
  const ready = document.createElement("span");
  ready.className = "pready";
  ready.textContent = player.ready ? "已准备" : "未准备";
  const slot = document.createElement("span");
  slot.className = "pslot";
  slot.textContent = `${player.slot + 1}`;

  const kick = document.createElement("button");
  kick.type = "button";
  kick.className = "seat-kick";
  kick.title = "踢出玩家";
  kick.textContent = "×";
  kick.addEventListener("click", (event) => {
    event.stopPropagation();
    pendingKickId = player.id;
    kickName.textContent = `${team.name} · ${player.name}`;
    kickModal.classList.remove("hidden");
  });

  el.append(dot, name, ready, slot, kick);
  return el;
}

function emptySeatEl(team: TeamState, slot: number, closed: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = closed ? "seat empty closed" : "seat empty";
  el.textContent = closed ? `已关闭 ${slot + 1}` : `空位 ${slot + 1}`;
  el.addEventListener("click", () => {
    send({ type: "close-seat", team: team.id, slot, closed: !closed });
  });
  if (!closed) bindSeatDrop(el, team, slot);
  return el;
}

function renderResult(snap: GameSnapshot): void {
  const result = snap.result;
  const winner = result?.winner ?? null;
  const key = JSON.stringify({
    winner,
    reason: result?.reason,
    players: snap.teams.flatMap((t) =>
      t.players.map((p) => [
        p.id,
        p.triggeredLines,
        p.cellsPlaced,
        p.assistLines,
        p.operations,
      ])
    ),
    canStart: snap.canStart,
  });
  if (key === lastResultKey) return;
  lastResultKey = key;

  const winnerTeam = winner === null ? null : snap.teams[winner];
  resultTitle.textContent = winnerTeam ? `${winnerTeam.name} 获胜！` : "平局";
  // 队伍没有颜色，获胜标题统一用金色
  resultTitle.style.color = "var(--gold)";

  // 获胜队在上、失败队在下；队伍内部所有人排成一行，MVP 放最中间。
  const order: (0 | 1)[] = winner === null ? [0, 1] : [winner, (1 - winner) as 0 | 1];
  resultTeamsEl.replaceChildren(
    ...order.map((teamIndex) => renderTeamBlock(snap.teams[teamIndex], winner))
  );

  btnRematch.disabled = !snap.canStart;
}

function renderTeamBlock(team: TeamState, winner: 0 | 1 | null): HTMLElement {
  const isWinner = winner !== null && winner === team.id;
  const isLoser = winner !== null && winner !== team.id;
  const block = document.createElement("section");
  block.className = `result-team-block${isWinner ? " winner" : ""}${isLoser ? " loser" : ""}`;

  const head = document.createElement("div");
  head.className = "result-team-head";
  const name = document.createElement("h2");
  name.textContent = team.name;
  const tag = document.createElement("span");
  tag.className = "result-team-tag";
  tag.textContent = winner === null ? "平局" : isWinner ? "获胜" : "亚军";
  head.append(name, tag);

  const members = assignTitles(team.players);
  const mvp = members.find((player) => player.title === "mvp");
  const others = members
    .filter((player) => player.title !== "mvp")
    .sort((a, b) => a.slot - b.slot);
  const arranged: PlayerWithTitle[] = others.slice();
  if (mvp) arranged.splice(Math.floor(members.length / 2), 0, mvp);

  const row = document.createElement("div");
  row.className = `member-row n-${Math.max(1, arranged.length)}`;
  row.append(...arranged.map((player) => renderMemberCard(player)));

  block.append(head, row);
  return block;
}

function renderMemberCard(player: PlayerWithTitle): HTMLElement {
  const card = document.createElement("div");
  card.className = `member-card${player.title === "mvp" ? " mvp" : ""}`;

  const dot = document.createElement("span");
  dot.className = "member-dot";
  dot.style.background = player.color;

  const name = document.createElement("span");
  name.className = "member-name";
  name.textContent = player.name;
  if (player.isBot) {
    const ai = document.createElement("span");
    ai.className = "member-bot";
    ai.textContent = "AI";
    name.append(ai);
  }

  const title = document.createElement("span");
  title.className = `member-title title-${player.title}`;
  title.textContent = player.titleLabel;

  card.append(dot, name, title);
  if (player.title === "mvp") {
    const crown = document.createElement("span");
    crown.className = "member-crown";
    crown.textContent = "★";
    card.append(crown);
  }
  return card;
}

/* ---------- 画布尺寸 + 加入信息 ---------- */

function fitCanvas(): void {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  canvas.style.width = `${Math.floor(1920 * scale)}px`;
  canvas.style.height = `${Math.floor(1080 * scale)}px`;
}

window.addEventListener("resize", fitCanvas);
fitCanvas();

async function loadJoinInfo(): Promise<void> {
  qrImg.src = "/api/qrcode";
  try {
    const res = await fetch("/api/join-url");
    const data = (await res.json()) as { url: string; roomId: string };
    if (!welcomeJoinUrl) {
      joinLink.href = data.url;
      joinLink.textContent = data.url;
    }
    roomIdEl.textContent = data.roomId;
  } catch {
    /* 忽略：welcome 消息里通常也带了链接 */
  }
}

void loadJoinInfo();

function loop(now: number): void {
  drawScene(ctx, lastSnap, now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
