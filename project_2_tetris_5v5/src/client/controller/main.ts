import type { Dir, GameSnapshot } from "../../shared/types.js";
import { assignTitles } from "../../shared/titles.js";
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
const toastEl = document.getElementById("toast")!;
const setup = document.getElementById("setup")!;
const setupTeamPill = document.getElementById("setup-team-pill")!;
const setupDot = document.getElementById("setup-dot")!;
const setupCurrentName = document.getElementById("setup-current-name")!;
const setupName = document.getElementById("setup-name") as HTMLInputElement;
const setupReady = document.getElementById("setup-ready") as HTMLButtonElement;
const latencyEl = document.getElementById("latency")!;
let setupPlayerId: string | null = null;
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
    history.pushState({ tetrisBackGuard: true }, "", location.href);
    window.addEventListener("popstate", () => {
      history.pushState({ tetrisBackGuard: true }, "", location.href);
      showToast("请勿后退，继续比赛");
    });
  } catch {
    /* 隐私模式/受限浏览器忽略 */
  }
}

installBackGuard();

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

function updateLatency(ms: number): void {
  const value = Math.max(0, Math.round(ms));
  latencyEl.textContent = `${value} ms`;
  latencyEl.className = `latency ${value < 80 ? "good" : value < 160 ? "mid" : "bad"}`;
}

socket.onOpen(() => {
  join();
  socket.send({ type: "ping", t: Date.now() });
});

socket.onClose(() => {
  myId = null;
  releaseAll();
  latencyEl.textContent = "-- ms";
  latencyEl.className = "latency";
  whoStatus.textContent = "连接断开，正在重连…";
});

socket.onMessage((msg) => {
  if (msg.type === "pong" && typeof msg.t === "number") {
    const ms = Date.now() - msg.t;
    updateLatency(ms);
    socket.send({ type: "latency", ms });
    return;
  }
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
  if (msg.type === "kicked") {
    myId = null;
    token = "";
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
    releaseAll();
    setup.hidden = true;
    overlayText.textContent = msg.message;
    overlay.hidden = false;
    btnRetry.hidden = true;
    whoStatus.textContent = "你已被移出房间";
    document.title = "已移出 · 羊羊方块总动员";
    socket.dispose();
    return;
  }
  if (msg.type === "snapshot") {
    lastSnap = msg.snapshot;
    renderIdentity(msg.snapshot);
  }
});

setInterval(() => {
  socket.send({ type: "ping", t: Date.now() });
}, 2000);

btnRetry.addEventListener("click", join);

function sendReady(): void {
  if (!myId) return;
  socket.send({ type: "ready", name: setupName.value });
  setupReady.disabled = true;
  setupReady.textContent = "准备中…";
}

setupReady.addEventListener("click", sendReady);
setupName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    sendReady();
  }
});

function renderIdentity(snap: GameSnapshot): void {
  const me = myId
    ? snap.teams.flatMap((t) => t.players).find((p) => p.id === myId)
    : undefined;
  if (!me) {
    setup.hidden = true;
    setupPlayerId = null;
    document.title = "未入座 · 羊羊方块总动员";
    whoName.textContent = "—";
    whoStatus.textContent = "你不在本局，请重新扫码或点「重新加入」";
    return;
  }

  const softDropEnabled = !!snap.softDropEnabled;
  softDropBtn.hidden = !softDropEnabled;

  const team = snap.teams[me.team];
  const other = snap.teams[1 - me.team];

  // 浏览器标签标题显示「队伍名 · 玩家名」，多标签测试时方便区分。
  document.title = `${team.name} · ${me.name}`;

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

  // 加入后、准备前：显示昵称输入 + 准备按钮；所有人准备后主持人才可以开始。
  const showSetup = snap.phase === "lobby" && !me.ready;
  setup.hidden = !showSetup;
  if (showSetup) {
    setupTeamPill.textContent = team.name;
    setupTeamPill.style.background = team.color;
    setupDot.style.background = me.color;
    setupCurrentName.textContent = me.name;
    if (setupPlayerId !== me.id) {
      setupPlayerId = me.id;
      setupName.value = me.name;
      setupReady.disabled = false;
      setupReady.textContent = "准 备";
    }
  } else {
    setupPlayerId = null;
  }

  if (snap.phase === "lobby") {
    whoStatus.textContent = `${team.name} ${team.players.length} 人 · ${other.name} ${other.players.length} 人 · ${
      me.ready ? "已准备，等待主持人开始" : "请先准备"
    }`;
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
    const mine = assignTitles(team.players).find((p) => p.id === me.id);
    const titleText = mine ? `你是「${mine.titleLabel}」` : "";
    whoStatus.textContent = `${winnerText} · ${titleText}`;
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
let softDropFlashTimer: ReturnType<typeof setTimeout> | null = null;
let lastSoftDropAt = 0;
let lastRotateAt = 0;
const ACTION_COOLDOWN_MS = 80;

function triggerSoftDrop(): void {
  if (softDropBtn.hidden) return;
  const now = Date.now();
  if (now - lastSoftDropAt < ACTION_COOLDOWN_MS) return;
  lastSoftDropAt = now;
  socket.send({ type: "soft-drop", active: true });
  softDropBtn.classList.add("active");
  if (softDropFlashTimer) clearTimeout(softDropFlashTimer);
  softDropFlashTimer = setTimeout(() => {
    softDropBtn.classList.remove("active");
  }, 140);
}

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
const softDropBtn = document.getElementById("soft-drop") as HTMLButtonElement;

function rotate(): void {
  const now = Date.now();
  if (now - lastRotateAt < ACTION_COOLDOWN_MS) return;
  lastRotateAt = now;
  socket.send({ type: "rotate" });
  rotateBtn.classList.add("active");
  window.setTimeout(() => rotateBtn.classList.remove("active"), 90);
}

rotateBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  rotate();
});

softDropBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  triggerSoftDrop();
});
softDropBtn.addEventListener(
  "touchstart",
  (e) => {
    e.preventDefault();
  },
  { passive: false }
);
softDropBtn.addEventListener("selectstart", (e) => e.preventDefault());
softDropBtn.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener("selectstart", (e) => e.preventDefault());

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

// 电脑上调试：只有比赛进行中才截获方向键 / WASD + 空格；
// 准备页的昵称输入、结算页等不拦截，避免 W/A/D 打不进输入框。
function canCaptureKeys(target: EventTarget | null): boolean {
  if (lastSnap?.phase !== "playing") return false;
  if (target instanceof HTMLInputElement) return false;
  if (target instanceof HTMLTextAreaElement) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return false;
  return true;
}

document.addEventListener("keydown", (e) => {
  if (!canCaptureKeys(e.target)) return;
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
    return;
  }
  if (e.code === "ArrowDown" || e.code === "KeyS") {
    e.preventDefault();
    if (!e.repeat) triggerSoftDrop();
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
