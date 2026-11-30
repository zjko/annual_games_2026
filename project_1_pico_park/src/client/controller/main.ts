import type { GameSnapshot, PlayerInput } from "../../shared/types.js";
import { GameSocket } from "../shared/ws.js";

type Action = "left" | "right" | "jump";

const whoName = document.getElementById("who-name")!;
const whoStatus = document.getElementById("who-status")!;
const pad = document.getElementById("pad")!;
const overlay = document.getElementById("overlay")!;
const overlayText = document.getElementById("overlay-text")!;
const btnRetry = document.getElementById("btn-retry")!;
const buttons = new Map<Action, HTMLElement>();
for (const el of pad.querySelectorAll<HTMLElement>("[data-action]")) {
  buttons.set(el.dataset.action as Action, el);
}

const socket = new GameSocket();
let myId: string | null = null;
let lastSnap: GameSnapshot | null = null;

/* ---------- 加入房间：打开页面即自动入座，名字和颜色由服务端分配 ---------- */

function join(): void {
  overlay.hidden = true;
  socket.send({ type: "join", role: "player" });
}

socket.onOpen(join);

socket.onClose(() => {
  // 服务端在断线时会收回座位，重连后要重新入座
  myId = null;
  whoStatus.textContent = "连接断开，正在重连…";
});

socket.onMessage((msg) => {
  if (msg.type === "error") {
    overlayText.textContent = msg.message;
    overlay.hidden = false;
    return;
  }
  if (msg.type === "welcome" && msg.playerId) {
    myId = msg.playerId;
    overlay.hidden = true;
    // 服务端先广播快照、后发 welcome，这里用已收到的快照立刻显示身份
    if (lastSnap) renderIdentity(lastSnap);
    return;
  }
  if (msg.type === "snapshot") {
    lastSnap = msg.snapshot;
    renderIdentity(msg.snapshot);
  }
});

btnRetry.addEventListener("click", join);

function renderIdentity(snap: GameSnapshot): void {
  const me = myId ? snap.players.find((p) => p.id === myId) : undefined;
  if (!me) return;

  whoName.textContent = `你是 ${me.name}`;
  document.documentElement.style.setProperty("--me", me.color);
  document.documentElement.style.setProperty("--me-ink", isDark(me.color) ? "#ffffff" : "#14141f");

  if (snap.phase === "lobby") {
    const need = snap.minPlayers - snap.players.length;
    whoStatus.textContent = need > 0 ? `等待队友，还差 ${need} 人` : "人齐了，等待开始";
  } else if (snap.phase === "countdown") {
    whoStatus.textContent = `${snap.countdown} 秒后开始，请看大屏`;
  } else {
    // 排行榜在闯关结束后定格，这时即使有人断线，榜上也还有他
    const mine = snap.ranking.find((r) => r.id === me.id);
    const standing = mine ? `${mine.score} 分 · 第 ${mine.rank} 名` : `${me.score} 分`;
    whoStatus.textContent =
      snap.phase === "victory"
        ? `闯关结束！${standing}`
        : // playing / cleared / intro：手柄上只提示第几关和自己的得分，怎么过关看大屏
          `第 ${snap.levelIndex + 1}/${snap.levelCount} 关 · ${standing}`;
  }
}

function isDark(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

/* ---------- 输入 ----------
 *
 * 每根手指（或每个键盘按键）是一个输入源，记录它当前按在哪个动作上以及按下的先后。
 * - 左/右互斥：两个都按着时，后按下的那个生效。
 * - 跳跃独立：与左右互不影响，可以同时生效。
 * 手指按住后在左右键之间滑动会直接切换方向，不需要抬手。
 */

const sources = new Map<string, { action: Action; seq: number }>();
const downPointers = new Set<number>();
let seq = 0;
let current: PlayerInput = { left: false, right: false, jump: false };

function setSource(id: string, action: Action | null): void {
  const held = sources.get(id)?.action ?? null;
  if (held === action) return;
  if (action) {
    sources.set(id, { action, seq: ++seq });
  } else {
    sources.delete(id);
  }
  sync();
}

function sync(): void {
  let left = 0;
  let right = 0;
  let jump = false;
  for (const s of sources.values()) {
    if (s.action === "left") left = Math.max(left, s.seq);
    else if (s.action === "right") right = Math.max(right, s.seq);
    else jump = true;
  }
  const next: PlayerInput = { left: left > right, right: right > left, jump };

  buttons.get("left")?.classList.toggle("active", next.left);
  buttons.get("right")?.classList.toggle("active", next.right);
  buttons.get("jump")?.classList.toggle("active", next.jump);

  if (next.left !== current.left || next.right !== current.right || next.jump !== current.jump) {
    current = next;
    socket.send({ type: "input", input: current });
  }
}

function releaseAll(): void {
  sources.clear();
  downPointers.clear();
  sync();
}

function actionAt(x: number, y: number): Action | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-action]");
  return (el?.dataset.action as Action | undefined) ?? null;
}

pad.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  downPointers.add(e.pointerId);
  setSource(`p${e.pointerId}`, actionAt(e.clientX, e.clientY));
});

window.addEventListener("pointermove", (e) => {
  if (!downPointers.has(e.pointerId)) return;
  setSource(`p${e.pointerId}`, actionAt(e.clientX, e.clientY));
});

function onPointerEnd(e: PointerEvent): void {
  if (!downPointers.delete(e.pointerId)) return;
  setSource(`p${e.pointerId}`, null);
}
window.addEventListener("pointerup", onPointerEnd);
window.addEventListener("pointercancel", onPointerEnd);

// 切到后台或失焦时不会收到抬手事件，主动松开所有按键，避免角色一直跑
window.addEventListener("blur", releaseAll);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) releaseAll();
});

document.addEventListener("contextmenu", (e) => e.preventDefault());
// iOS Safari 的双指缩放手势
document.addEventListener("gesturestart", (e) => e.preventDefault());

// 电脑上调试用：方向键 / WASD / 空格
const KEYS: Record<string, Action> = {
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
  Space: "jump",
  ArrowUp: "jump",
  KeyW: "jump",
};

document.addEventListener("keydown", (e) => {
  const action = KEYS[e.code];
  if (!action) return;
  e.preventDefault();
  if (!e.repeat) setSource(`k${e.code}`, action);
});

document.addEventListener("keyup", (e) => {
  if (KEYS[e.code]) setSource(`k${e.code}`, null);
});

// 输入只在变化时发送；这里低频补发一次当前状态，重连后服务端能立刻对齐
setInterval(() => {
  socket.send({ type: "input", input: current });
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

socket.connect();
