import type { GameSnapshot, PlayerState } from "../../shared/types.js";
import { rankPlayers, type RankedPlayer } from "../../shared/ranking.js";
import { drawScene } from "./render.js";
import { GameSocket } from "../shared/ws.js";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

const lobbyEl = document.getElementById("lobby")!;
const resultEl = document.getElementById("result")!;
const resultTitle = document.getElementById("result-title")!;
const resultReason = document.getElementById("result-reason")!;
const resultScore = document.getElementById("result-score")!;
const resultMvp = document.getElementById("result-mvp")!;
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
const resultRanking = document.getElementById("result-ranking")!;

const socket = new GameSocket();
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

socket.connect();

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
      ? `开始比赛（${n}v${n}）`
      : "开始比赛";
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
    loser: result?.loserPlayerId,
    scores: snap.teams.map((t) => t.score),
    players: snap.teams.flatMap((t) => t.players.map((p) => [p.id, p.score])),
    canStart: snap.canStart,
  });
  if (key === lastResultKey) return;
  lastResultKey = key;

  const winnerTeam = winner === null ? null : snap.teams[winner];
  resultTitle.textContent = winnerTeam ? `${winnerTeam.name} 获胜！` : "平局";
  // 队伍没有颜色，获胜标题统一用金色
  resultTitle.style.color = "var(--gold)";

  const reasonText: Record<string, string> = {
    topout: "对手有人被顶穿，比赛立即结束",
    time: "2:30 时间到，按团队总分决胜",
    overtime: "加时赛先消一行，拿到决胜分",
    draw: "加时结束，双方同分",
  };
  resultReason.textContent = reasonText[result?.reason ?? ""] ?? "";

  const scoreLine = document.createElement("span");
  const teamA = document.createElement("span");
  teamA.className = "team-a";
  teamA.textContent = `${snap.teams[0].name} ${snap.teams[0].score.toLocaleString("en-US")}`;
  const colon = document.createElement("span");
  colon.textContent = "  :  ";
  const teamB = document.createElement("span");
  teamB.className = "team-b";
  teamB.textContent = `${snap.teams[1].name} ${snap.teams[1].score.toLocaleString("en-US")}`;
  scoreLine.append(teamA, colon, teamB);
  resultScore.replaceChildren(scoreLine);

  const ranking = rankPlayers(snap.teams);
  resultRanking.replaceChildren(
    ...ranking.map((player) => resultRow(player, result?.loserPlayerId))
  );

  const top = ranking.filter((player) => player.rank === 1);
  if (top.length > 0) {
    const names = top.slice(0, 3).map((p) => `${p.teamName} ${p.name}`).join("、");
    const more = top.length > 3 ? ` 等 ${top.length} 人` : "";
    resultMvp.textContent = `个人得分第 1 名：${names}${more} · ${top[0].score.toLocaleString("en-US")} 分`;
  } else {
    resultMvp.textContent = "";
  }

  btnRematch.disabled = !snap.canStart;
  resultHint.textContent = snap.canStart
    ? "按个人得分倒排；同分并列。可以「再来一局」，或「换一批」让下一组扫码。"
    : "有玩家掉线或人数不齐：等他们回到手柄页，或按「换一批」。";
}

function resultRow(player: RankedPlayer, loserId?: string): HTMLElement {
  const row = document.createElement("div");
  row.className = player.rank === 1 ? "rank-row top" : "rank-row";

  const rank = document.createElement("span");
  rank.className = "rank-no";
  rank.textContent = String(player.rank);

  const team = document.createElement("span");
  team.className = "rank-team";
  team.textContent = player.teamName;

  const who = document.createElement("span");
  who.className = "rank-who";
  const dot = document.createElement("span");
  dot.className = "rank-dot";
  dot.style.background = player.color;
  const name = document.createElement("span");
  name.className = "rank-name";
  name.textContent = player.name;
  who.append(dot, name);
  if (player.id === loserId) {
    const tag = document.createElement("span");
    tag.className = "rank-tag";
    tag.textContent = "卡住";
    who.append(tag);
  }

  const score = document.createElement("span");
  score.className = "rank-score";
  score.textContent = player.score.toLocaleString("en-US");

  const lines = document.createElement("span");
  lines.className = "rank-lines";
  lines.textContent = `${player.lines} 行`;

  row.append(rank, team, who, score, lines);
  return row;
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
