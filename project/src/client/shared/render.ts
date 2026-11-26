import { LEVELS } from "../../shared/levels.js";
import type { DoorState, GameSnapshot, GoalState, LevelState, PlayerState, SwitchState } from "../../shared/types.js";
import { FLAG_SCORES, PLAYER_H, PLAYER_W, SWITCH_LABELS, TICK_RATE, WORLD_H, WORLD_W } from "../../shared/types.js";

/*
 * 机关的视觉语言（整个画面统一）：
 * - 橙色 = 需要去踩 / 去按的机关；绿色 = 已经踩住 / 已经打开。
 * - 每个机关头顶有编号 ①②，门楣上有同样编号的指示灯，电缆把机关连到它控制的门。
 * - 金色 = 终点区和旗杆。
 */
const COLOR_TODO = "#FF9F1C";
const COLOR_TODO_DARK = "#B86E00";
const COLOR_DONE = "#3DDC84";
const COLOR_DONE_DARK = "#0B3D22";
const COLOR_GOAL = "#FFE66D";
const COLOR_WARN = "#FF6B6B";
const COLOR_PANEL = "rgba(15, 15, 26, 0.82)";
const COLOR_METAL = "#2b2f3f";
const FONT_CJK = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
const FONT_UI = `Fredoka, ${FONT_CJK}`;

const CN_COUNT = ["零", "一", "两", "三", "四", "五"];

/** latch 门升起来的时间；hold 门开关都更快，松手的后果要立刻看得见。 */
const DOOR_LATCH_MS = 600;
const DOOR_HOLD_MS = 220;
const LAMP_GAP = 52;

/* ---------- 跨帧的动画状态（只影响画面，不影响判定） ---------- */

/** 每扇门的升起进度 0–1，key 是「关卡 id / 门 id」。 */
const doorAnim = new Map<string, number>();
/** 旗子当前画在多高（像素），朝着实际层数平滑移动。 */
let flagShown = 0;
let animLevelId = "";
let lastDrawAt = 0;

/** 上一帧每个角色的得分；和这一帧一比就知道谁刚加了分。 */
const shownScores = new Map<string, number>();
/** 加分时飘起来的「+10」「全员 +300」。坐标是世界坐标。 */
const scorePopups: Array<{ x: number; y: number; text: string; size: number; bornAt: number }> = [];
const POPUP_MS = 1500;

export function drawGame(
  ctx: CanvasRenderingContext2D,
  snapshot: GameSnapshot,
  opts?: { showHud?: boolean }
): void {
  const canvas = ctx.canvas;
  const scale = Math.min(canvas.width / WORLD_W, canvas.height / WORLD_H);
  const ox = (canvas.width - WORLD_W * scale) / 2;
  const oy = (canvas.height - WORLD_H * scale) / 2;
  const { level, players } = snapshot;

  const now = performance.now();
  const dt = Math.min(100, now - lastDrawAt);
  lastDrawAt = now;
  // 换关或重新开局时动画从头来：门直接是关着的，而不是播放一遍「关门」
  const fresh = snapshot.phase === "lobby" || snapshot.phase === "countdown" || snapshot.phase === "intro";
  if (level.id !== animLevelId || fresh) {
    animLevelId = level.id;
    doorAnim.clear();
    flagShown = 0;
  }

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, "#3d5a80");
  grad.addColorStop(0.55, "#6fa8c7");
  grad.addColorStop(1, "#98c1d9");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  drawClouds(ctx, canvas.width, canvas.height);

  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  drawBackgroundBlocks(ctx);

  for (const plat of level.platforms) {
    drawPlatform(ctx, plat.x, plat.y, plat.w, plat.h);
  }

  const reached = new Set(level.goal.reachedBy);
  if (level.goal.flag) {
    drawFlagpole(ctx, level.goal, dt);
  } else {
    drawGoal(ctx, level.goal, players.filter((p) => reached.has(p.id)).length, players.length);
  }

  level.switches.forEach((sw, i) => drawCable(ctx, level, sw, i));
  for (const door of level.doors) {
    drawDoor(ctx, level, door, stepDoorAnim(level, door, dt));
  }
  level.switches.forEach((sw, i) => drawSwitch(ctx, level, sw, i, now / 1000));

  for (const p of players) {
    drawCat(ctx, p, reached.has(p.id));
  }

  trackScores(snapshot, now);
  drawScorePopups(ctx, now);

  ctx.restore();

  if (opts?.showHud !== false) {
    drawHud(ctx, snapshot);
    drawOverlayBanner(ctx, snapshot);
  }
}

function drawClouds(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  const clouds = [
    [w * 0.1, h * 0.12, 120],
    [w * 0.35, h * 0.08, 90],
    [w * 0.7, h * 0.14, 140],
  ];
  for (const [x, y, r] of clouds) {
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.45, 0, 0, Math.PI * 2);
    ctx.ellipse(x + r * 0.6, y + 4, r * 0.75, r * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBackgroundBlocks(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "rgba(0,0,0,0.06)";
  for (let x = 0; x < WORLD_W; x += 48) {
    for (let y = 0; y < WORLD_H; y += 48) {
      if ((x / 48 + y / 48) % 2 === 0) {
        ctx.fillRect(x, y, 48, 48);
      }
    }
  }
}

function drawPlatform(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = 8;
  ctx.fillStyle = "#2d6a4f";
  roundRect(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.fillStyle = "#52b788";
  roundRect(ctx, x, y - 6, w, Math.min(18, h), r);
  ctx.fill();
  ctx.strokeStyle = "#1b4332";
  ctx.lineWidth = 3;
  roundRect(ctx, x, y, w, h, r);
  ctx.stroke();
}

/* ---------- 机关之间的关系 ---------- */

const switchLabel = (index: number): string => SWITCH_LABELS[index] ?? String(index + 1);

/** 这个机关控制的门（作为开门条件，或者作为锁定踏板）。 */
function doorOf(level: LevelState, sw: SwitchState): DoorState | undefined {
  return level.doors.find((d) => d.switchIds.includes(sw.id) || d.lockSwitchId === sw.id);
}

/** 门已经永久打开：机关不用再管了。 */
function isSettled(door: DoorState | undefined): boolean {
  if (!door) return false;
  return door.mode === "latch" ? door.open : door.locked === true;
}

type Lamp = { index: number; x: number; isLock: boolean };

/**
 * 门楣上的指示灯：先是开门条件的各个机关，锁定踏板（如果有）排在最后、隔开一点。
 * 电缆也接到同一个横坐标。
 */
function doorLamps(level: LevelState, door: DoorState): { lamps: Lamp[]; width: number } {
  const ids = door.lockSwitchId ? [...door.switchIds, door.lockSwitchId] : door.switchIds;
  const lockGap = door.lockSwitchId ? 14 : 0;
  const span = (ids.length - 1) * LAMP_GAP + lockGap;
  const cx = door.rect.x + door.rect.w / 2;
  const lamps = ids.map((id, i): Lamp => {
    const isLock = id === door.lockSwitchId;
    return {
      index: level.switches.findIndex((s) => s.id === id),
      x: cx - span / 2 + i * LAMP_GAP + (isLock ? lockGap : 0),
      isLock,
    };
  });
  return { lamps, width: Math.max(door.rect.w + 28, span + LAMP_GAP) };
}

function stepDoorAnim(level: LevelState, door: DoorState, dt: number): number {
  const key = `${level.id}/${door.id}`;
  const target = door.open ? 1 : 0;
  const step = dt / (door.mode === "hold" ? DOOR_HOLD_MS : DOOR_LATCH_MS);
  const prev = doorAnim.get(key) ?? 0;
  const next = prev < target ? Math.min(target, prev + step) : Math.max(target, prev - step);
  doorAnim.set(key, next);
  return next;
}

/* ---------- 通用小部件 ---------- */

/** 圆形编号牌：机关头顶和门楣指示灯共用，保证两处的编号长得一样。 */
function drawBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  index: number,
  fill: string,
  ink: string,
  glow: boolean
): void {
  ctx.save();
  if (glow) {
    ctx.shadowColor = fill;
    ctx.shadowBlur = 16;
  }
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.font = `800 ${Math.round(r * 1.2)}px ${FONT_UI}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(index + 1), cx, cy + 1);
  ctx.restore();
}

/** 深色底的胶囊形文字标签。align 决定 x 是标签的左沿、中心还是右沿。 */
function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  cy: number,
  text: string,
  color: string,
  size: number,
  align: "left" | "center" | "right" = "center"
): void {
  ctx.save();
  ctx.font = `700 ${size}px ${FONT_CJK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const pw = ctx.measureText(text).width + size * 1.5;
  const ph = size + 14;
  const cx = align === "left" ? x + pw / 2 : align === "right" ? x - pw / 2 : x;
  ctx.fillStyle = COLOR_PANEL;
  roundRect(ctx, cx - pw / 2, cy - ph / 2, pw, ph, ph / 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, cx, cy + 1);
  ctx.restore();
}

/** 机关头顶「来这里」的标记：跳动的编号牌 + 向下的箭头。返回编号牌的纵坐标。 */
function drawCallout(ctx: CanvasRenderingContext2D, cx: number, top: number, index: number, time: number): number {
  const badgeY = top + Math.sin(time * 5) * 4;
  drawBadge(ctx, cx, badgeY, 16, index, COLOR_TODO, "#ffffff", false);

  ctx.save();
  ctx.fillStyle = COLOR_TODO;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 11, badgeY + 23);
  ctx.lineTo(cx + 11, badgeY + 23);
  ctx.lineTo(cx, badgeY + 38);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  return badgeY;
}

/** 带深色描边的短文字（机关旁的「踩住」之类）。 */
function drawCaption(ctx: CanvasRenderingContext2D, cx: number, cy: number, text: string, color: string): void {
  ctx.save();
  ctx.font = `800 16px ${FONT_CJK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "rgba(15, 15, 26, 0.85)";
  ctx.strokeText(text, cx, cy);
  ctx.fillStyle = color;
  ctx.fillText(text, cx, cy);
  ctx.restore();
}

/* ---------- 踏板和按钮 ---------- */

function drawSwitch(
  ctx: CanvasRenderingContext2D,
  level: LevelState,
  sw: SwitchState,
  index: number,
  time: number
): void {
  const door = doorOf(level, sw);
  const settled = isSettled(door);
  if (sw.kind === "button") {
    drawButton(ctx, level, sw, index, settled, time);
  } else {
    drawPlate(ctx, sw, index, door, settled, time);
  }
}

/**
 * 踏板：一块嵌在台面上的大按钮。
 * 没人踩：橙色凸起 + 头顶跳动的编号和箭头 + 一句怎么踩；
 * 踩住了：陷下去变绿 + 「已踩住」；
 * 门永久打开后：保持绿色、不再提示，避免让人以为还要回去踩。
 */
function drawPlate(
  ctx: CanvasRenderingContext2D,
  sw: SwitchState,
  index: number,
  door: DoorState | undefined,
  settled: boolean,
  time: number
): void {
  const { x, y, w, h } = sw.rect;
  const surface = y + h;
  const cx = x + w / 2;
  const on = sw.pressed || settled;

  ctx.save();
  ctx.fillStyle = COLOR_METAL;
  roundRect(ctx, x, surface - 8, w, 10, 3);
  ctx.fill();

  const capH = sw.pressed ? 4 : 14;
  ctx.fillStyle = on ? COLOR_DONE : COLOR_TODO;
  ctx.strokeStyle = on ? COLOR_DONE_DARK : COLOR_TODO_DARK;
  ctx.lineWidth = 2;
  roundRect(ctx, x + 5, surface - 7 - capH, w - 10, capH + 1, 4);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (settled) return;

  if (sw.pressed) {
    drawBadge(ctx, cx, surface - 108, 16, index, COLOR_DONE, COLOR_DONE_DARK, true);
    drawPill(ctx, cx, surface - 82, "已踩住", COLOR_DONE, 11);
    return;
  }

  drawCallout(ctx, cx, surface - 108, index, time);
  const isLock = door?.lockSwitchId === sw.id;
  const caption = isLock ? "踩下锁门" : door?.mode === "hold" ? "踩住别松" : "踩住";
  drawCaption(ctx, cx, surface - 40, caption, COLOR_TODO);
}

/**
 * 高处的按钮：装在墙上（贴着世界边界时）或一根立柱上，高度正好是「踩着一个队友」的身高。
 * 没人按：橙色凸起 + 头顶编号 + 「叠起来按」；按住了：变绿 + 「已按住」。
 */
function drawButton(
  ctx: CanvasRenderingContext2D,
  level: LevelState,
  sw: SwitchState,
  index: number,
  settled: boolean,
  time: number
): void {
  const { x, y, w, h } = sw.rect;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const on = sw.pressed || settled;
  const onLeftWall = x <= 0;
  const onRightWall = x + w >= WORLD_W;

  ctx.save();
  ctx.fillStyle = COLOR_METAL;
  if (onLeftWall || onRightWall) {
    // 墙上的底座：一块贴墙的面板
    const plateX = onLeftWall ? x - 6 : x + w - 8;
    roundRect(ctx, plateX, y - 10, 14, h + 20, 4);
    ctx.fill();
  } else {
    // 立柱：从按钮一直插到脚下的地面
    const ground = groundBelow(level, cx, y + h);
    ctx.fillRect(cx - 4, y + h - 2, 8, ground - (y + h) + 2);
    roundRect(ctx, cx - 16, ground - 8, 32, 8, 3);
    ctx.fill();
  }

  // 按钮本体：没按时鼓出来，按住后缩回去
  const inset = sw.pressed ? 7 : 2;
  ctx.fillStyle = COLOR_METAL;
  roundRect(ctx, x + 2, y, w - 4, h, 8);
  ctx.fill();
  ctx.fillStyle = on ? COLOR_DONE : COLOR_TODO;
  ctx.strokeStyle = on ? COLOR_DONE_DARK : COLOR_TODO_DARK;
  ctx.lineWidth = 2;
  roundRect(ctx, x + 2 + inset, y + inset, w - 4 - inset * 2, h - inset * 2, 6);
  ctx.fill();
  ctx.stroke();
  // 手掌印：告诉大家这是用身体去碰的，不是踩的
  ctx.fillStyle = on ? COLOR_DONE_DARK : COLOR_TODO_DARK;
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(3, 7 - inset / 2), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (settled) return;

  // 标记放在按钮上方：按钮所在的高度是上面那个人的身体，再往上才不挡名字
  if (sw.pressed) {
    drawBadge(ctx, cx, y - 62, 16, index, COLOR_DONE, COLOR_DONE_DARK, true);
    drawPill(ctx, cx, y - 92, "已按住", COLOR_DONE, 11);
    return;
  }
  const badgeY = drawCallout(ctx, cx, y - 62, index, time);
  drawCaption(ctx, Math.max(cx, 48), badgeY - 30, "叠起来按住", COLOR_TODO);
}

/** 横坐标 cx 处、高度 fromY 以下最近的地形顶面。 */
function groundBelow(level: LevelState, cx: number, fromY: number): number {
  let best = WORLD_H;
  for (const p of level.platforms) {
    if (cx >= p.x && cx <= p.x + p.w && p.y >= fromY) best = Math.min(best, p.y);
  }
  return best;
}

/**
 * 从机关连到它控制的门的电缆：没踩是暗色虚线，踩住后整条亮绿。
 * 机关所在的台子紧挨着门时，电缆从台子内部横着接到门边；
 * 否则走地面下方接到门底，每个机关一条线槽，互不重叠。
 */
function drawCable(ctx: CanvasRenderingContext2D, level: LevelState, sw: SwitchState, index: number): void {
  const door = doorOf(level, sw);
  if (!door) return;

  const { x, y, w, h } = sw.rect;
  const cx = x + w / 2;
  const startY = y + h + (sw.kind === "button" ? 0 : 4);
  const groundY = door.rect.y + door.rect.h;
  const doorLeft = door.rect.x;
  const doorRight = door.rect.x + door.rect.w;
  const on = sw.pressed || isSettled(door);

  ctx.save();
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (on) {
    ctx.strokeStyle = COLOR_DONE;
    ctx.shadowColor = COLOR_DONE;
    ctx.shadowBlur = 10;
  } else {
    ctx.strokeStyle = "rgba(8, 28, 21, 0.75)";
    ctx.setLineDash([8, 8]);
  }

  ctx.beginPath();
  ctx.moveTo(cx, startY);
  const touchesDoor = x + w >= doorLeft - 12 && x <= doorRight + 12;
  if (touchesDoor && sw.kind !== "button") {
    const laneY = Math.min(startY + 30, groundY - 10);
    ctx.lineTo(cx, laneY);
    ctx.lineTo(cx < doorLeft ? doorLeft - 4 : doorRight + 4, laneY);
  } else {
    const laneY = groundY + 24 + index * 9;
    const endX = doorLamps(level, door).lamps.find((l) => l.index === index)?.x ?? doorLeft;
    ctx.lineTo(cx, laneY);
    ctx.lineTo(endX, laneY);
    ctx.lineTo(endX, groundY + 8);
  }
  ctx.stroke();
  ctx.restore();
}

/* ---------- 大门 ---------- */

/**
 * 大门：上锁的门板 + 门楣上与机关同编号的指示灯 + 一句说明。
 * progress 从 0 到 1 是门板向上升起的进度；完全打开后只剩门框。
 */
function drawDoor(ctx: CanvasRenderingContext2D, level: LevelState, door: DoorState, progress: number): void {
  const { x, y, w, h } = door.rect;
  const cx = x + w / 2;
  const lintelH = 52;
  const settled = isSettled(door);
  const accent = door.open ? COLOR_DONE : COLOR_TODO;

  // 门框立柱（只是装饰，不挡路）
  ctx.fillStyle = COLOR_METAL;
  ctx.fillRect(x - 10, y, 8, h);
  ctx.fillRect(x + w + 2, y, 8, h);

  if (progress < 1) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - 4, y, w + 8, h);
    ctx.clip();
    ctx.translate(0, -progress * (h + 4));

    ctx.fillStyle = "#5c4033";
    roundRect(ctx, x, y, w, h, 4);
    ctx.fill();
    ctx.strokeStyle = "#3d2817";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = "#8b5a2b";
    for (let py = y + 20; py < y + h - 12; py += 58) {
      ctx.fillRect(x + 8, py, w - 16, 8);
    }

    // 锁
    const ly = y + h / 2;
    ctx.strokeStyle = "#e8e8f0";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, ly - 6, 11, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = COLOR_TODO;
    ctx.strokeStyle = COLOR_TODO_DARK;
    ctx.lineWidth = 2.5;
    roundRect(ctx, cx - 18, ly - 6, 36, 28, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#3d2817";
    ctx.beginPath();
    ctx.arc(cx, ly + 5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - 1.5, ly + 5, 3, 9);
    ctx.restore();
  }

  // 门楣 + 指示灯
  const { lamps, width } = doorLamps(level, door);
  ctx.fillStyle = COLOR_METAL;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  roundRect(ctx, cx - width / 2, y - lintelH, width, lintelH, 10);
  ctx.fill();
  ctx.stroke();
  for (const lamp of lamps) {
    const sw = level.switches[lamp.index];
    if (!sw) continue;
    const on = sw.pressed || settled;
    if (lamp.isLock) {
      // 锁定踏板和开门条件之间画一道分隔线
      ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
      ctx.fillRect(lamp.x - LAMP_GAP / 2 - 7, y - lintelH + 10, 2, lintelH - 20);
    }
    drawBadge(
      ctx,
      lamp.x,
      y - lintelH / 2,
      16,
      lamp.index,
      on ? COLOR_DONE : "#4a4f63",
      on ? COLOR_DONE_DARK : "#a8adc2",
      on
    );
  }

  drawPill(ctx, cx, y - lintelH - 26, doorCaption(level, door), accent, 17);
}

function doorCaption(level: LevelState, door: DoorState): string {
  const labels = door.switchIds
    .map((id) => switchLabel(level.switches.findIndex((s) => s.id === id)))
    .join(" ");
  const count = door.switchIds.length;

  if (door.mode === "latch") {
    if (door.open) return "大门已打开";
    if (count === 1) return `踩下 ${labels} 就能开门`;
    return `${CN_COUNT[count] ?? count}人同时踩住 ${labels} 才能开门`;
  }
  if (door.locked) return "大门已锁定，不会再关";
  if (door.open) return `门开着！${labels} 别松开`;
  return `按住 ${labels} 门才开，一松就关`;
}

/* ---------- 终点 ---------- */

/** 终点区：金色光柱标出判定范围，旗子旁写明已到达人数。 */
function drawGoal(
  ctx: CanvasRenderingContext2D,
  goal: GoalState,
  reachedCount: number,
  total: number
): void {
  const { x, y, w, h } = goal.rect;
  const surface = y + h;

  ctx.save();
  const glow = ctx.createLinearGradient(0, y, 0, surface);
  glow.addColorStop(0, "rgba(255, 230, 109, 0)");
  glow.addColorStop(1, "rgba(255, 230, 109, 0.45)");
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);

  ctx.strokeStyle = "rgba(255, 230, 109, 0.95)";
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(x, y + 40);
  ctx.lineTo(x, surface);
  ctx.stroke();
  ctx.setLineDash([]);

  const poleX = x + w - 30;
  const top = surface - 118;
  ctx.strokeStyle = "#f4f4f4";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(poleX, surface);
  ctx.lineTo(poleX, top);
  ctx.stroke();
  ctx.fillStyle = COLOR_GOAL;
  ctx.strokeStyle = "#8a6d00";
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(poleX, top);
  ctx.lineTo(poleX - 46, top + 14);
  ctx.lineTo(poleX, top + 28);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const text = total > 0 ? `终点 ${reachedCount}/${total}` : "终点";
  drawPill(ctx, x + w / 2, surface - 150, text, COLOR_GOAL, 18);
}

/**
 * 旗杆（最终关）：立在终点区左沿，杆上每 48px（一个角色的身高）一格，格子旁标着这一层的分数。
 * 旗子升到「过了旗杆的人里站得最高的那位」所在的层；已经拿到的层数和分数亮成金色。
 */
function drawFlagpole(ctx: CanvasRenderingContext2D, goal: GoalState, dt: number): void {
  const flag = goal.flag;
  if (!flag) return;
  const { x, y, w, h } = goal.rect;
  const base = y + h;
  const poleX = x + 8;
  const topLayer = FLAG_SCORES.length - 1;

  flagShown += (flag.layers * PLAYER_H - flagShown) * Math.min(1, dt / 180);

  ctx.save();
  // 旗杆右边是结算区：淡淡的金色，提示「把塔运到这里」
  const glow = ctx.createLinearGradient(x, 0, x + w, 0);
  glow.addColorStop(0, "rgba(255, 230, 109, 0.32)");
  glow.addColorStop(1, "rgba(255, 230, 109, 0.06)");
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);

  // 每层一格：刻度 + 分数（写在杆的左边，塔过杆之后不会一直挡着）
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let layer = 1; layer <= topLayer; layer++) {
    const tickY = base - layer * PLAYER_H;
    const got = layer <= flag.layers;
    ctx.strokeStyle = got ? COLOR_GOAL : "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(poleX - 10, tickY);
    ctx.lineTo(poleX + 10, tickY);
    ctx.stroke();

    // 分数写在这一层的正中间、旗子的左边：旗尖指着哪个数，就是现在的得分
    const labelY = tickY + PLAYER_H / 2;
    ctx.font = `800 ${got ? 17 : 15}px ${FONT_UI}`;
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(15, 15, 26, 0.8)";
    ctx.strokeText(String(FLAG_SCORES[layer]), poleX - 52, labelY);
    ctx.fillStyle = got ? COLOR_GOAL : "rgba(255, 255, 255, 0.85)";
    ctx.fillText(String(FLAG_SCORES[layer]), poleX - 52, labelY);
  }

  // 杆和杆顶的球
  ctx.strokeStyle = "#f4f4f4";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(poleX, base);
  ctx.lineTo(poleX, y);
  ctx.stroke();
  ctx.fillStyle = COLOR_GOAL;
  ctx.strokeStyle = "#8a6d00";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(poleX, y - 6, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 旗子：挂在杆的左边，停在已达到那一层的正中间（还没人过杆时落在杆脚）
  const flagY = base - Math.max(14, flagShown - PLAYER_H / 2) - 12;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(poleX, flagY);
  ctx.lineTo(poleX - 44, flagY + 12);
  ctx.lineTo(poleX, flagY + 24);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const text = flag.layers > 0 ? `旗子 ${flag.layers} 层 · 每人 ${flag.score} 分` : "叠得越高 · 分越高";
  drawPill(ctx, poleX, y - 42, text, COLOR_GOAL, 17);
}

/* ---------- 角色 ---------- */

function drawCat(ctx: CanvasRenderingContext2D, p: PlayerState, reachedGoal: boolean): void {
  const { x, y, color, facing, name } = p;
  const w = PLAYER_W;
  const h = PLAYER_H;

  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  if (facing < 0) ctx.scale(-1, 1);
  ctx.translate(-w / 2, -h / 2);

  // 深色描边：让小白、小黄这类浅色角色在浅色天空背景上也清晰可辨
  const dark = isDarkColor(color);
  const ink = dark ? "#ffffff" : "#1a1a2e";
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(20, 20, 35, 0.75)";
  ctx.lineWidth = 2.5;
  ctx.lineJoin = "round";

  ctx.beginPath();
  ctx.moveTo(8, 12);
  ctx.lineTo(4, 0);
  ctx.lineTo(18, 10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w - 8, 12);
  ctx.lineTo(w - 4, 0);
  ctx.lineTo(w - 18, 10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  roundRect(ctx, 4, 10, w - 8, h - 14, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(14, 28, 4, 0, Math.PI * 2);
  ctx.arc(26, 28, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = dark ? "#1a1a2e" : "#fff";
  ctx.beginPath();
  ctx.arc(15, 27, 1.5, 0, Math.PI * 2);
  ctx.arc(27, 27, 1.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(20, 34, 6, 0, Math.PI);
  ctx.stroke();

  ctx.restore();

  // 到达过终点的角色，名字后面打勾
  ctx.fillStyle = reachedGoal ? "rgba(11, 61, 34, 0.9)" : "rgba(0,0,0,0.55)";
  ctx.font = "600 11px Noto Sans SC, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const label = reachedGoal ? `${name.slice(0, 8)} ✓` : name.slice(0, 8);
  const lw = ctx.measureText(label).width + 12;
  roundRect(ctx, x + w / 2 - lw / 2, y - 22, lw, 18, 6);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.fillText(label, x + w / 2, y - 9);
}

/* ---------- 得分飘字 ---------- */

/**
 * 比较这一帧和上一帧的得分，给刚加的分冒一个飘字：
 * - 机关分是个人的：在那个角色头顶冒「+10」。
 * - 旗杆分是全队的：五个人挤在一起各冒一个会糊成一片，改成在旗杆顶上冒一个「全员 +N」。
 * - 过关奖励不冒字：这时画面正中的结算横幅已经写着「全员 +100 分…」。
 */
function trackScores(snapshot: GameSnapshot, now: number): void {
  const { players, level } = snapshot;
  const gains: Array<{ p: PlayerState; amount: number }> = [];
  const present = new Set<string>();
  for (const p of players) {
    present.add(p.id);
    const before = shownScores.get(p.id);
    // 第一次见到这个角色（刚打开大屏、刚入座）不算加分；新的一局清零也不冒字
    if (before !== undefined && p.score > before) gains.push({ p, amount: p.score - before });
    shownScores.set(p.id, p.score);
  }
  for (const id of shownScores.keys()) {
    if (!present.has(id)) shownScores.delete(id);
  }
  if (gains.length === 0 || snapshot.phase !== "playing") return;

  const everyone = gains.length === players.length && gains.every((g) => g.amount === gains[0].amount);
  if (level.goal.flag && everyone) {
    const { x, y } = level.goal.rect;
    scorePopups.push({ x: x + 8, y: y - 84, text: `全员 +${gains[0].amount}`, size: 30, bornAt: now });
    return;
  }
  for (const { p, amount } of gains) {
    scorePopups.push({ x: p.x + PLAYER_W / 2, y: p.y - 30, text: `+${amount}`, size: 22, bornAt: now });
  }
}

function drawScorePopups(ctx: CanvasRenderingContext2D, now: number): void {
  while (scorePopups.length > 0 && now - scorePopups[0].bornAt > POPUP_MS) scorePopups.shift();
  if (scorePopups.length === 0) return;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const popup of scorePopups) {
    const t = (now - popup.bornAt) / POPUP_MS;
    // 先快后慢地往上飘 44px，最后三分之一渐渐消失
    const rise = 44 * (1 - (1 - t) * (1 - t));
    ctx.globalAlpha = t < 0.66 ? 1 : Math.max(0, (1 - t) / 0.34);
    ctx.font = `700 ${popup.size}px ${FONT_UI}`;
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(15, 15, 26, 0.9)";
    ctx.strokeText(popup.text, popup.x, popup.y - rise);
    ctx.fillStyle = COLOR_GOAL;
    ctx.fillText(popup.text, popup.x, popup.y - rise);
  }
  ctx.restore();
}

function isDarkColor(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

/* ---------- 画布上的界面：关卡名、计时、过场 ---------- */

function formatClock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** 左上角：第几关；右上角：本局用时；正上方：本关剩余时间（剩得越多，过关的时间奖励越多）。 */
function drawHud(ctx: CanvasRenderingContext2D, snapshot: GameSnapshot): void {
  if (snapshot.phase === "lobby") return;
  const { width } = ctx.canvas;
  const { level, levelIndex, levelCount } = snapshot;

  drawPill(ctx, 20, 34, `第 ${levelIndex + 1}/${levelCount} 关 · ${level.name}`, "#ffffff", 20, "left");
  drawPill(ctx, width - 20, 34, `用时 ${formatClock(snapshot.elapsedMs)}`, "#ffffff", 20, "right");

  if (snapshot.phase === "playing") {
    const secondsLeft = Math.ceil(level.ticksLeft / TICK_RATE);
    const clock = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;
    drawPill(ctx, width / 2, 38, `剩余 ${clock}`, secondsLeft <= 30 ? COLOR_WARN : COLOR_GOAL, 28);
  }
}

function drawOverlayBanner(ctx: CanvasRenderingContext2D, snapshot: GameSnapshot): void {
  const { width, height } = ctx.canvas;
  const cx = width / 2;
  const cy = height / 2;
  const levelNo = snapshot.levelIndex + 1;

  const dim = (alpha: number): void => {
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    ctx.fillRect(0, 0, width, height);
  };
  // 文字底下垫一条深色横幅，免得和关卡里的标注叠在一起看不清
  const band = (top: number, bottom: number): void => {
    ctx.fillStyle = "rgba(15, 15, 26, 0.78)";
    ctx.fillRect(0, top, width, bottom - top);
  };
  const text = (value: string, y: number, size: number, color: string, font = FONT_CJK): void => {
    ctx.font = `700 ${size}px ${font}`;
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(4, size / 8);
    ctx.strokeStyle = "rgba(15, 15, 26, 0.85)";
    ctx.strokeText(value, cx, y);
    ctx.fillStyle = color;
    ctx.fillText(value, cx, y);
  };

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (snapshot.phase === "countdown" && snapshot.countdown > 0) {
    dim(0.35);
    text(String(snapshot.countdown), cy, 96, COLOR_GOAL, FONT_UI);
  } else if (snapshot.phase === "intro") {
    // 新关卡亮相：画面定格，先看清地形再开始
    dim(0.3);
    band(cy - 124, cy + 100);
    text(`第 ${levelNo} 关`, cy - 86, 32, COLOR_GOAL);
    text(snapshot.level.name, cy - 16, 84, "#ffffff");
    const tip = LEVELS[snapshot.levelIndex]?.tips[0];
    if (tip) text(tip, cy + 62, 26, "#ffffff");
  } else if (snapshot.phase === "cleared") {
    // 本关结算：通过是绿色，超时是红色，跳过是白色；第二行写这一关加了多少分
    const color = snapshot.levelEnd === "cleared" ? COLOR_DONE : snapshot.levelEnd === "timeout" ? COLOR_WARN : "#ffffff";
    dim(0.2);
    band(cy - 84, cy + 76);
    text(snapshot.message, cy - 22, 56, color);
    if (snapshot.detail) text(snapshot.detail, cy + 40, 28, "#ffffff");
  } else if (snapshot.phase === "victory") {
    dim(0.35);
    drawRanking(ctx, snapshot);
  }
  ctx.restore();
}

/** 全部结束后的个人排行榜：名次、角色、得分，第一名用金色。 */
function drawRanking(ctx: CanvasRenderingContext2D, snapshot: GameSnapshot): void {
  const { width, height } = ctx.canvas;
  const cx = width / 2;
  const rows = snapshot.ranking.slice(0, 5);
  const rowH = 60;
  const tableTop = height / 2 - (rows.length * rowH) / 2 + 6;
  const top = tableTop - 96;
  const bottom = tableTop + rows.length * rowH + 64;

  ctx.save();
  ctx.fillStyle = "rgba(15, 15, 26, 0.86)";
  ctx.fillRect(0, top, width, bottom - top);

  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.font = `700 44px ${FONT_CJK}`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText("🏆 最终排名", cx, top + 48);

  rows.forEach((row, i) => {
    const y = tableTop + i * rowH + rowH / 2;
    const first = row.rank === 1;
    const ink = first ? COLOR_GOAL : "#ffffff";

    ctx.fillStyle = first ? "rgba(255, 230, 109, 0.14)" : "rgba(255, 255, 255, 0.06)";
    roundRect(ctx, cx - 300, y - rowH / 2 + 4, 600, rowH - 8, 14);
    ctx.fill();

    ctx.textAlign = "left";
    ctx.font = `700 28px ${FONT_CJK}`;
    ctx.fillStyle = ink;
    ctx.fillText(`第 ${row.rank} 名`, cx - 276, y + 1);

    ctx.fillStyle = row.color;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx - 128, y, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = `700 32px ${FONT_CJK}`;
    ctx.fillStyle = ink;
    ctx.fillText(row.name.slice(0, 8), cx - 100, y + 1);

    ctx.textAlign = "right";
    ctx.font = `700 36px ${FONT_UI}`;
    ctx.fillText(`${row.score} 分`, cx + 276, y + 1);
  });

  const layers = snapshot.level.goal.flag?.layers ?? 0;
  const flagText = layers > 0 ? `旗子升到第 ${layers} 层` : "旗子没有升起来";
  ctx.textAlign = "center";
  ctx.font = `600 24px ${FONT_CJK}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.fillText(`${flagText} · 用时 ${formatClock(snapshot.elapsedMs)}`, cx, bottom - 34);
  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export { WORLD_W, WORLD_H };
