import type { GameSnapshot, PlayerState, TeamState } from "../../shared/types.js";
import { assignTitles, type PlayerWithTitle } from "../../shared/titles.js";
import { GameSocket } from "../shared/ws.js";
import { drawScene } from "./render.js";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

const lobbyEl = document.getElementById("lobby")!;
const resultEl = document.getElementById("result")!;
const resultTitle = document.getElementById("result-title")!;
const resultReason = document.getElementById("result-reason")!;
const resultDetail = document.getElementById("result-detail")!;
const resultTeamsEl = document.getElementById("result-teams")!;
const resultHint = document.getElementById("result-hint")!;
const btnStart = document.getElementById("btn-start") as HTMLButtonElement;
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
const seatGrids = [
  document.getElementById("seats-0")!,
  document.getElementById("seats-1")!,
];

const socket = new GameSocket();
const demoMode = new URLSearchParams(location.search).has("demo");
let lastSnap: GameSnapshot | null = null;
let welcomeJoinUrl = "";
let lastLobbyKey = "";
let lastResultKey = "";

socket.onOpen(() => {
  socket.send({ type: "join", role: "display" });
});

socket.onMessage((msg) => {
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
    lobbyHint.textContent = msg.message;
  }
});

document.getElementById("btn-start")?.addEventListener("click", () => {
  socket.send({ type: "start" });
});

document.getElementById("btn-clear")?.addEventListener("click", () => {
  if (window.confirm("清空所有座位，让下一组扫码？")) {
    socket.send({ type: "clear-seats" });
  }
});

document.getElementById("btn-rematch")?.addEventListener("click", () => {
  socket.send({ type: "start" });
});

document.getElementById("btn-new")?.addEventListener("click", () => {
  if (window.confirm("清空所有座位，让下一组扫码？")) {
    socket.send({ type: "clear-seats" });
  }
});

if (!demoMode) socket.connect();

/* ---------- 大厅 / 结算覆盖层 ---------- */

function renderOverlays(snap: GameSnapshot): void {
  const isLobby = snap.phase === "lobby";
  lobbyEl.classList.toggle("hidden", !isLobby);
  resultEl.classList.toggle("hidden", snap.phase !== "result");

  if (isLobby) renderLobby(snap);
  if (snap.phase === "result") renderResult(snap);
}

function renderLobby(snap: GameSnapshot): void {
  roomIdEl.textContent = snap.roomId;

  const key = JSON.stringify({
    teams: snap.teams.map((t) => t.players.map((p) => [p.slot, p.name, p.color, p.connected])),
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
      ? `开始建造（${n}v${n}）`
      : "开始建造";
  lobbyHint.textContent = snap.message;

  for (let ti = 0; ti < 2; ti++) {
    const team = snap.teams[ti];
    teamCols[ti].dataset.team = String(ti);
    countEls[ti].textContent = `${team.players.length}/${snap.maxTeamSize}`;
    const seats: HTMLElement[] = [];
    for (let slot = 0; slot < snap.maxTeamSize; slot++) {
      const player = team.players.find((p) => p.slot === slot);
      if (player) {
        seats.push(seatEl(player));
      } else {
        const empty = document.createElement("div");
        empty.className = "seat empty";
        empty.textContent = `空位 ${slot + 1}`;
        seats.push(empty);
      }
    }
    seatGrids[ti].replaceChildren(...seats);
  }
}

function seatEl(player: PlayerState): HTMLElement {
  const el = document.createElement("div");
  el.className = "seat";
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.style.background = player.color;
  const name = document.createElement("span");
  name.className = "pname";
  name.textContent = player.name;
  const slot = document.createElement("span");
  slot.className = "pslot";
  slot.textContent = `${player.slot + 1}`;
  el.append(dot, name, slot);
  return el;
}

function renderResult(snap: GameSnapshot): void {
  const result = snap.result;
  const winner = result?.winner ?? null;
  const key = JSON.stringify({
    winner,
    reason: result?.reason,
    coverage: result?.coverage,
    correct: result?.correctCells,
    waste: result?.wasteCells,
    players: snap.teams.flatMap((t) =>
      t.players.map((p) => [
        p.id,
        p.correctCells,
        p.perfectBricks,
        p.roofCells,
        p.operations,
      ])
    ),
    canStart: snap.canStart,
  });
  if (key === lastResultKey) return;
  lastResultKey = key;

  const winnerTeam = winner === null ? null : snap.teams[winner];
  resultTitle.textContent = winnerTeam ? `${winnerTeam.name} 获胜！` : "平局";
  resultTitle.style.color = "var(--gold)";

  const reasonText: Record<string, string> = {
    castle: "率先把城堡蓝图堆到 100%，封顶获胜",
    time: "2:30 时间到，按城堡完整度决胜",
    overtime: "加时赛率先补上一块城堡砖",
    sealed: "双方吊塔都被堵住，按完整度与废料决胜",
    draw: "双方完整度与废料完全相同",
  };
  resultReason.textContent = reasonText[result?.reason ?? ""] ?? "";
  resultDetail.textContent = snap.detail;

  // 获胜队在上、失败队在下；队伍内部所有人排成一行，MVP 放最中间。
  const order: (0 | 1)[] = winner === null ? [0, 1] : [winner, (1 - winner) as 0 | 1];
  resultTeamsEl.replaceChildren(
    ...order.map((teamIndex) => renderTeamBlock(snap.teams[teamIndex], winner))
  );

  btnRematch.disabled = !snap.canStart;
  resultHint.textContent = snap.canStart
    ? "最终按称号颁奖：首席建筑师在队伍最中间；完整度和废料都保留展示。可以「再来一局」，或「换一批」让下一组扫码。"
    : "有玩家掉线或人数不齐：等他们回到手柄页，或按「换一批」。";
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
  const coverage = document.createElement("span");
  coverage.className = "result-team-coverage";
  coverage.textContent = `完整度 ${team.coverage}% · 正确 ${team.correctCells}/${team.targetCells} · 废料 ${team.wasteCells}`;
  head.append(name, tag, coverage);

  const members = assignTitles(team.players);
  const mvp = members.find((player) => player.title === "architect");
  const others = members
    .filter((player) => player.title !== "architect")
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
  card.className = `member-card${player.title === "architect" ? " mvp" : ""}`;

  const dot = document.createElement("span");
  dot.className = "member-dot";
  dot.style.background = player.color;

  const name = document.createElement("span");
  name.className = "member-name";
  name.textContent = player.name;

  const title = document.createElement("span");
  title.className = `member-title title-${player.title}`;
  title.textContent = player.titleLabel;

  const stat = document.createElement("span");
  stat.className = "member-stat";
  stat.textContent = `城堡 ${player.correctCells} 格`;

  card.append(dot, name, title, stat);
  if (player.title === "architect") {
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

if (demoMode) {
  void (async () => {
    const { createDemoSnapshot } = await import("./demo.js");
    lastSnap = createDemoSnapshot();
    renderOverlays(lastSnap);
  })();
} else {
  void loadJoinInfo();
}

function loop(now: number): void {
  drawScene(ctx, lastSnap, now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
