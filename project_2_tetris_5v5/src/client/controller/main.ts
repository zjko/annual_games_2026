import type { Dir, GameSnapshot } from "../../shared/types.js";
import { rankPlayers } from "../../shared/ranking.js";
import { GameSocket } from "../shared/ws.js";

const TOKEN_KEY = "tetris5v5-token";

const teamPill = document.getElementById("team-pill")!;
const colorDot = document.getElementById("color-dot")!;
const whoName = document.getElementById("who-name")!;
const whoStatus = document.getElementById("who-status")!;
const pad = document.getElementById("pad")!;
const overlay = document.getElementById("overlay")!;
const overlayText = document.getElementById("overlay-text")!;
const btnRetry = document.getElementById("btn-retry")!;
const buttons = new Map<string, HTMLElement>();
for (const el of pad.querySelectorAll<HTMLElement>("[data-action]")) {
  buttons.set(el.dataset.action!, el);
}

const socket = new GameSocket();
let myId: string | null = null;
let lastSnap: GameSnapshot | null = null;

/*
 * 座位 token 放 sessionStorage：
 * - 同一浏览器每个标签页有独立存储 → 重复打开链接 = 多个新玩家；
 * - 同一标签页刷新会保留 token → 比赛中刷新/断线重连回到原座位
 *   （大厅里服务端会立刻释放座位，刷新会重新入座）。
 * 如果用 localStorage，所有标签页共享同一个 token，多个标签页只会算一个玩家。
 */
let token = "";
try {
  token = sessionStorage.getItem(TOKEN_KEY) ?? "";
} catch {
  /* 隐私模式忽略 */
}

/* ---------- 加入房间：打开即自动入座，队伍和颜色由服务端分配 ---------- */

function join(): void {
  overlay.hidden = true;
  socket.send({ type: "join", role: "player", token: token || undefined });
}

socket.onOpen(join);

socket.onClose(() => {
  myId = null;
  releaseAll();
  whoStatus.textContent = "连接断开，正在重连…";
});

socket.onMessage((msg) => {
  if (msg.type === "error") {
    overlayText.textContent = msg.message;
    overlay.hidden = false;
    return;
  }
  if (msg.type === "welcome") {
    if (msg.token) {
      token = msg.token;
      try {
        sessionStorage.setItem(TOKEN_KEY, token);
      } catch {
        /* 隐私模式忽略 */
      }
    }
    if (msg.playerId) {
      myId = msg.playerId;
      overlay.hidden = true;
      if (lastSnap) renderIdentity(lastSnap);
    }
    return;
  }
  if (msg.type === "snapshot") {
    lastSnap = msg.snapshot;
    renderIdentity(msg.snapshot);
  }
});

btnRetry.addEventListener("click", join);

function renderIdentity(snap: GameSnapshot): void {
  const me = myId
    ? snap.teams.flatMap((t) => t.players).find((p) => p.id === myId)
    : undefined;
  if (!me) {
    whoName.textContent = "—";
    whoStatus.textContent = "你不在本局，请重新扫码或点「重新加入」";
    return;
  }

  const team = snap.teams[me.team];
  const other = snap.teams[1 - me.team];

  document.documentElement.style.setProperty("--team", team.color);
  document.documentElement.style.setProperty("--me", me.color);
  document.documentElement.style.setProperty(
    "--me-ink",
    isDark(me.color) ? "#ffffff" : "#14141f"
  );
  teamPill.textContent = team.name;
  teamPill.style.background = team.color;
  colorDot.style.background = me.color;
  whoName.textContent = me.name;
  // 小黑的深色名字在深色背景上看不清：文字用浅色，色块/按钮仍然显示真实颜色
  whoName.style.color = isDark(me.color) ? "#E6EAF8" : me.color;

  if (snap.phase === "lobby") {
    whoStatus.textContent = `${team.name} ${team.players.length} 人 · ${other.name} ${other.players.length} 人 · 等待主持人开始`;
  } else if (snap.phase === "countdown") {
    whoStatus.textContent = `${snap.countdown} 秒后开始，请看大屏`;
  } else if (snap.phase === "playing") {
    whoStatus.textContent = `${team.name} ${team.score.toLocaleString("en-US")} 分 · 你 ${me.score} 分 · ${me.lines} 行`;
  } else {
    const winner = snap.result?.winner;
    const winnerText =
      winner === null || winner === undefined
        ? "平局"
        : `${snap.teams[winner].name}获胜`;
    const ranking = rankPlayers(snap.teams);
    const mine = ranking.find((p) => p.id === me.id);
    const rankText = mine ? `第 ${mine.rank} 名 / ${ranking.length} · ` : "";
    whoStatus.textContent = `${winnerText} · ${rankText}你 ${me.score} 分 · ${me.lines} 行`;
  }
}

/* ---------- 输入 ----------
 *
 * 只有左 / 右 / 旋转三件事：
 * - 左、右是「按住」；两个都按着时，后按下的生效。
 * - 旋转是点按，按下立即发一次，不连发。
 * - 没有软降 / 硬降，方块只按服务端的速度下落。
 */

type TouchAction = "left" | "right";

const touchPointers = new Map<number, TouchAction>();
let leftTouch = false;
let rightTouch = false;
let leftKey = false;
let rightKey = false;
let lastDir: Dir = 0;
let currentDir: Dir = 0;

function sync(): void {
  const left = leftTouch || leftKey;
  const right = rightTouch || rightKey;
  let dir: Dir = 0;
  if (left && right) dir = lastDir;
  else if (left) dir = -1;
  else if (right) dir = 1;

  if (dir !== currentDir) {
    currentDir = dir;
    socket.send({ type: "input", dir });
  }
  buttons.get("left")?.classList.toggle("active", dir === -1);
  buttons.get("right")?.classList.toggle("active", dir === 1);
}

function pressLeft(): void {
  leftTouch = true;
  lastDir = -1;
  sync();
}

function pressRight(): void {
  rightTouch = true;
  lastDir = 1;
  sync();
}

function releaseTouch(action: TouchAction): void {
  if (action === "left") leftTouch = false;
  else rightTouch = false;
  sync();
}

function onPointerDown(e: PointerEvent, action: TouchAction): void {
  e.preventDefault();
  touchPointers.set(e.pointerId, action);
  if (action === "left") pressLeft();
  else pressRight();
}

function onPointerEnd(e: PointerEvent): void {
  const action = touchPointers.get(e.pointerId);
  if (!action) return;
  touchPointers.delete(e.pointerId);
  const stillHeld = [...touchPointers.values()].includes(action);
  if (!stillHeld) releaseTouch(action);
}

const leftBtn = buttons.get("left")!;
const rightBtn = buttons.get("right")!;
leftBtn.addEventListener("pointerdown", (e) => onPointerDown(e, "left"));
rightBtn.addEventListener("pointerdown", (e) => onPointerDown(e, "right"));
window.addEventListener("pointerup", onPointerEnd);
window.addEventListener("pointercancel", onPointerEnd);

const rotateBtn = buttons.get("rotate")!;

function rotate(): void {
  socket.send({ type: "rotate" });
  rotateBtn.classList.add("active");
  window.setTimeout(() => rotateBtn.classList.remove("active"), 90);
}

rotateBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  rotate();
});

function releaseAll(): void {
  touchPointers.clear();
  leftTouch = false;
  rightTouch = false;
  leftKey = false;
  rightKey = false;
  lastDir = 0;
  sync();
}

// 切到后台或失焦时不会收到抬手事件，主动松开所有按键
window.addEventListener("blur", releaseAll);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) releaseAll();
});

document.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener("gesturestart", (e) => e.preventDefault());

// 电脑上调试：方向键 / WASD + 空格旋转
document.addEventListener("keydown", (e) => {
  if (e.code === "ArrowLeft" || e.code === "KeyA") {
    e.preventDefault();
    if (!e.repeat) {
      leftKey = true;
      lastDir = -1;
      sync();
    }
    return;
  }
  if (e.code === "ArrowRight" || e.code === "KeyD") {
    e.preventDefault();
    if (!e.repeat) {
      rightKey = true;
      lastDir = 1;
      sync();
    }
    return;
  }
  if (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "Space") {
    e.preventDefault();
    if (!e.repeat) rotate();
  }
});

document.addEventListener("keyup", (e) => {
  if (e.code === "ArrowLeft" || e.code === "KeyA") {
    leftKey = false;
    sync();
  } else if (e.code === "ArrowRight" || e.code === "KeyD") {
    rightKey = false;
    sync();
  }
});

// 输入只在变化时发送；这里低频补发一次当前状态，重连后服务端能立刻对齐
setInterval(() => {
  socket.send({ type: "input", dir: currentDir });
}, 250);

/* ---------- 保持屏幕常亮：锁屏会断开连接并丢掉座位 ---------- */

type WakeLockNavigator = Navigator & {
  wakeLock?: { request(type: "screen"): Promise<unknown> };
};

async function keepAwake(): Promise<void> {
  try {
    await (navigator as WakeLockNavigator).wakeLock?.request("screen");
  } catch {
    /* 非 HTTPS 或浏览器不支持时忽略 */
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void keepAwake();
});
void keepAwake();

function isDark(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

socket.connect();
