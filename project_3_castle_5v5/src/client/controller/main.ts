import type { BrickKey, Dir, GameSnapshot } from "../../shared/types.js";
import { SHAPES } from "../../shared/bricks.js";
import { assignTitles } from "../../shared/titles.js";
import { GameSocket } from "../shared/ws.js";

const TOKEN_KEY = "castle5v5-token";

const teamPill = document.getElementById("team-pill")!;
const colorDot = document.getElementById("color-dot")!;
const whoName = document.getElementById("who-name")!;
const whoStatus = document.getElementById("who-status")!;
const nextCanvas = document.getElementById("next") as HTMLCanvasElement;
const nextCtx = nextCanvas.getContext("2d")!;
const pad = document.getElementById("pad")!;
const overlay = document.getElementById("overlay")!;
const overlayText = document.getElementById("overlay-text")!;
const btnRetry = document.getElementById("btn-retry")!;
const toastEl = document.getElementById("toast")!;
const buttons = new Map<string, HTMLElement>();
for (const el of pad.querySelectorAll<HTMLElement>("[data-action]")) {
  buttons.set(el.dataset.action!, el);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(message: string): void {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1800);
}

/*
 * 浏览器侧防误触：
 * 压一条 history 哨兵，用户按返回/左滑返回时立刻 push 回来，页面不离开。
 * iOS 的系统边缘手势无法 100% 拦截，但绝大多数情况下会回到本页。
 */
function installBackGuard(): void {
  try {
    history.pushState({ castleBackGuard: true }, "", location.href);
    window.addEventListener("popstate", () => {
      history.pushState({ castleBackGuard: true }, "", location.href);
      showToast("请勿后退，继续砌城堡");
    });
  } catch {
    /* 隐私模式/受限浏览器忽略 */
  }
}

installBackGuard();

const socket = new GameSocket();
let myId: string | null = null;
let lastSnap: GameSnapshot | null = null;
let currentNextKey: BrickKey | null = null;
let currentColor = "#8a8aa8";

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
  whoName.style.color = isDark(me.color) ? "#E6EAF8" : me.color;

  currentColor = me.color;
  if (currentNextKey !== me.nextKey) {
    currentNextKey = me.nextKey;
    drawNextPiece(me.nextKey, me.color);
  }

  if (snap.phase === "lobby") {
    whoStatus.textContent = `${team.name} ${team.players.length} 人 · ${other.name} ${other.players.length} 人 · 等待主持人开始`;
  } else if (snap.phase === "countdown") {
    whoStatus.textContent = `${snap.countdown} 秒后开始，请看大屏`;
  } else if (snap.phase === "playing") {
    if (me.blocked) {
      whoStatus.textContent = `${team.name} ${team.coverage}% · 你的吊塔被堵住了，看队友收尾`;
    } else if (!me.connected) {
      whoStatus.textContent = `${team.name} ${team.coverage}% · 掉线中，回到本页可继续`;
    } else {
      whoStatus.textContent = `${team.name} ${team.coverage}% · 正确 ${me.correctCells} 格 · 废料 ${me.wasteCells} 格`;
    }
  } else {
    const winner = snap.result?.winner;
    const winnerText =
      winner === null || winner === undefined ? "平局" : `${snap.teams[winner].name}获胜`;
    const mine = assignTitles(team.players).find((p) => p.id === me.id);
    const titleText = mine ? `你是「${mine.titleLabel}」` : "";
    whoStatus.textContent = `${winnerText} · ${titleText}`;
  }
}

function drawNextPiece(key: BrickKey, color: string): void {
  nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
  const state = SHAPES[key][0];
  const cell = Math.min(18, Math.floor(54 / Math.max(state.w, state.h)));
  const w = state.w * cell;
  const h = state.h * cell;
  const ox = (nextCanvas.width - w) / 2;
  const oy = (nextCanvas.height - h) / 2;

  for (const c of state.cells) {
    const x = ox + c.x * cell;
    const y = oy + c.y * cell;
    nextCtx.fillStyle = color;
    roundRect(nextCtx, x + 1, y + 1, cell - 2, cell - 2, 3);
    nextCtx.fill();
    nextCtx.fillStyle = "rgba(255,255,255,0.28)";
    roundRect(nextCtx, x + 3, y + 2, cell - 6, 2, 1);
    nextCtx.fill();
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/* ---------- 输入 ----------
 *
 * 四个动作：
 * - 左、右是「按住」；两个都按着时，后按下的生效。
 * - 旋转是点按，按下立即发一次，不连发。
 * - 落下是点按：一直落到最底下并立刻锁定。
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
const dropBtn = buttons.get("drop")!;

function flash(el: HTMLElement): void {
  el.classList.add("active");
  window.setTimeout(() => el.classList.remove("active"), 90);
}

function rotate(): void {
  socket.send({ type: "rotate" });
  flash(rotateBtn);
  vibrate(12);
}

function drop(): void {
  socket.send({ type: "drop" });
  flash(dropBtn);
  vibrate(18);
}

rotateBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  rotate();
});

dropBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  drop();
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

// 电脑上调试：方向键 / WASD + 空格落下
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
  if (e.code === "ArrowUp" || e.code === "KeyW") {
    e.preventDefault();
    if (!e.repeat) rotate();
    return;
  }
  if (e.code === "ArrowDown" || e.code === "KeyS" || e.code === "Space" || e.code === "Enter") {
    e.preventDefault();
    if (!e.repeat) drop();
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

function vibrate(ms: number): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* 忽略 */
  }
}

function isDark(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

// 提前画一个占位，避免首屏空白
drawNextPiece("single", currentColor);
socket.connect();
