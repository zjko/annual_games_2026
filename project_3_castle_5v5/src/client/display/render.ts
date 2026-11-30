import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  CASTLE_FLAGS,
  CASTLE_GATE,
  CASTLE_WINDOWS,
  REGION,
  castleRegionAt,
  isCastleCell,
  spawnColumnFor,
  type Region,
} from "../../shared/castle.js";
import { SHAPES } from "../../shared/bricks.js";
import {
  ROSTER,
  type ActivePieceState,
  type GameSnapshot,
  type LastEvent,
  type PlayerState,
  type TeamState,
} from "../../shared/types.js";

const CANVAS_W = 1920;
const CANVAS_H = 1080;

const PANEL_Y = 116;
const PANEL_H = 900;
const PANEL_W = 872;
const LEFT_X = 36;
const RIGHT_X = 1012;
const VS_X = 908;
const VS_W = 104;
const PAD = 28;

const BOARD_Y = 220;
const CELL = 26;
const BOARD_W = BOARD_WIDTH * CELL;
const BOARD_H = BOARD_HEIGHT * CELL;
const SIDE_W = 180;
const SIDE_GAP = 18;
const STRIP_Y = 905;
const STRIP_H = 100;

const FONT =
  '"Microsoft YaHei", "PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC", system-ui, sans-serif';
const NUMBER_FONT = '"Bahnschrift", "DIN Alternate", "Consolas", "SFMono-Regular", monospace';

const COLORS = {
  bg: "#060812",
  panel: "#0D1324",
  panel2: "#141C34",
  text: "#F4F6FF",
  muted: "#8D96B2",
  gold: "#FFD23F",
  red: "#FF5A5F",
  green: "#4CD97B",
  blue: "#3D9BFF",
  cyan: "#22D3EE",
  sky: "#070B17",
  line: "rgba(255,255,255,0.045)",
  boardLine: "rgba(170,190,255,0.055)",
};

type Material = {
  fill: string;
  top: string;
  bottom: string;
  accent: string;
};

const MATERIALS: Record<Region, Material> = {
  [REGION.EMPTY]: {
    fill: "#000000",
    top: "#000000",
    bottom: "#000000",
    accent: "rgba(0,0,0,0)",
  },
  [REGION.WALL]: {
    fill: "#C9A66B",
    top: "#E8CE9B",
    bottom: "#8E7042",
    accent: "rgba(111,86,49,0.45)",
  },
  [REGION.ROOF]: {
    fill: "#3E6FD9",
    top: "#78A2FF",
    bottom: "#27479B",
    accent: "rgba(170,205,255,0.42)",
  },
  [REGION.GOLD]: {
    fill: "#FFD23F",
    top: "#FFF2A8",
    bottom: "#C99718",
    accent: "rgba(255,255,255,0.55)",
  },
  [REGION.BASE]: {
    fill: "#7B6A50",
    top: "#9E8A6A",
    bottom: "#4E4232",
    accent: "rgba(255,255,255,0.12)",
  },
};

const STARS = (() => {
  let seed = 20260214;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: 54 }, () => ({
    x: rand(),
    y: rand() * 0.32,
    r: 0.7 + rand() * 1.5,
    phase: rand() * Math.PI * 2,
  }));
})();

export function drawScene(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot | null,
  now: number
): void {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  drawBackground(ctx, now);

  if (!snap) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `600 30px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("正在连接大屏…", CANVAS_W / 2, CANVAS_H / 2);
    return;
  }

  drawHeader(ctx, snap, now);

  if (snap.phase === "lobby") {
    drawLobbyBackdrop(ctx, now);
    return;
  }

  drawTeamPanel(ctx, snap, snap.teams[0], LEFT_X, true, now);
  drawTeamPanel(ctx, snap, snap.teams[1], RIGHT_X, false, now);
  drawVs(ctx);

  if (snap.overtime) drawOvertimeBanner(ctx);

  if (snap.phase === "countdown") drawCountdown(ctx, snap.countdown);
  if (snap.phase === "result") {
    ctx.fillStyle = "rgba(4,6,14,0.38)";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  if (snap.phase !== "result") drawEvents(ctx, snap);
  drawBottomMessage(ctx, snap);
}

function drawBackground(ctx: CanvasRenderingContext2D, now: number): void {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const glow = ctx.createRadialGradient(960, -160, 40, 960, 560, 1180);
  glow.addColorStop(0, "rgba(78,104,190,0.24)");
  glow.addColorStop(0.5, "rgba(30,42,84,0.10)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // 远处星点：只在画面上半部分，避免干扰面板
  for (const star of STARS) {
    const twinkle = 0.45 + 0.35 * Math.sin(now / 900 + star.phase);
    ctx.globalAlpha = twinkle * 0.6;
    ctx.fillStyle = "#DCE6FF";
    ctx.beginPath();
    ctx.arc(star.x * CANVAS_W, star.y * CANVAS_H, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(255,255,255,0.018)";
  ctx.fillRect(0, CANVAS_H - 6, CANVAS_W, 6);
}

function drawHeader(ctx: CanvasRenderingContext2D, snap: GameSnapshot, now: number): void {
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText("2026 年会 · 团队建造", 48, 38);

  ctx.fillStyle = COLORS.text;
  ctx.font = `800 38px ${FONT}`;
  ctx.fillText("5v5 堆城堡", 48, 76);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 17px ${FONT}`;
  ctx.fillText("每队 5 人 · 共享一块棋盘 · 先堆满城堡者获胜", 48, 108);

  // 中央计时器
  const pillW = snap.overtime ? 250 : 230;
  const pillX = CANVAS_W / 2 - pillW / 2;
  roundRect(ctx, pillX, 30, pillW, 64, 20);
  ctx.fillStyle = "rgba(18,24,44,0.95)";
  ctx.fill();
  ctx.strokeStyle = snap.overtime
    ? "rgba(255,210,63,0.75)"
    : timeLeft(snap) <= 30_000
      ? "rgba(255,90,95,0.8)"
      : "rgba(255,255,255,0.10)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = snap.overtime
    ? COLORS.gold
    : timeLeft(snap) <= 30_000
      ? COLORS.red
      : COLORS.text;
  ctx.font = `700 ${snap.overtime ? 30 : 40}px ${NUMBER_FONT}`;
  const clock = formatClock(timeLeft(snap));
  ctx.fillText(snap.overtime ? `加时 ${clock}` : clock, CANVAS_W / 2, 63);

  // 右上角：房间 + 状态
  ctx.textAlign = "right";
  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 16px ${FONT}`;
  ctx.fillText(`房间 ${snap.roomId}`, CANVAS_W - 48, 54);
  ctx.fillStyle = snap.phase === "playing" ? "rgba(76,217,123,0.95)" : COLORS.muted;
  ctx.font = `600 15px ${FONT}`;
  const status =
    snap.phase === "countdown"
      ? "准备开始"
      : snap.phase === "playing"
        ? "建造进行中"
        : snap.phase === "result"
          ? "建造结束"
          : "等待加入";
  ctx.fillText(status, CANVAS_W - 48, 84);

  if (snap.phase === "playing" && timeLeft(snap) <= 30_000 && !snap.overtime) {
    const pulse = 0.35 + 0.25 * Math.sin(now / 160);
    ctx.fillStyle = `rgba(255,90,95,${pulse})`;
    ctx.fillRect(0, CANVAS_H - 4, CANVAS_W, 4);
  }
}

function drawLobbyBackdrop(ctx: CanvasRenderingContext2D, now: number): void {
  const scale = 13;
  const castleW = 21 * scale;
  const castleH = 18 * scale;
  const ox = (CANVAS_W - castleW) / 2;
  const oy = CANVAS_H - castleH - 34;

  ctx.save();
  for (let y = 0; y < BOARD_HEIGHT; y++) {
    for (let x = 0; x < BOARD_WIDTH; x++) {
      const region = maskRegion(x, y);
      if (region === REGION.EMPTY) continue;
      const material = MATERIALS[region];
      ctx.globalAlpha = 0.10;
      ctx.fillStyle = material.fill;
      ctx.fillRect(ox + (x - 1) * scale, oy + (y - 8) * scale, scale - 1, scale - 1);
    }
  }
  ctx.globalAlpha = 1;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(244,246,255,0.07)";
  ctx.font = `800 132px ${FONT}`;
  ctx.fillText("CASTLE", CANVAS_W / 2, 440);
  ctx.fillStyle = "rgba(141,150,178,0.55)";
  ctx.font = `600 22px ${FONT}`;
  ctx.fillText("扫码加入，凑齐两队后开始建造", CANVAS_W / 2, 530);

  const pulse = 0.5 + 0.5 * Math.sin(now / 700);
  ctx.globalAlpha = 0.4 + pulse * 0.3;
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(CANVAS_W / 2 - 90, 570, 180, 3);
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawTeamPanel(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  x: number,
  isLeft: boolean,
  now: number
): void {
  const danger = team.players.some((p) => p.blocked && p.connected);
  const complete = team.complete;

  roundRect(ctx, x, PANEL_Y, PANEL_W, PANEL_H, 26);
  ctx.fillStyle = COLORS.panel;
  ctx.fill();
  ctx.strokeStyle = complete
    ? "rgba(255,210,63,0.62)"
    : danger
      ? `rgba(255,90,95,${0.48 + 0.22 * Math.sin(now / 150)})`
      : "rgba(255,255,255,0.075)";
  ctx.lineWidth = complete || danger ? 3 : 2;
  ctx.stroke();

  const tint = ctx.createLinearGradient(x, PANEL_Y, x, PANEL_Y + 200);
  tint.addColorStop(0, "rgba(88,112,180,0.18)");
  tint.addColorStop(1, "rgba(88,112,180,0)");
  ctx.save();
  roundRect(ctx, x + 2, PANEL_Y + 2, PANEL_W - 4, 200, 24);
  ctx.clip();
  ctx.fillStyle = tint;
  ctx.fillRect(x, PANEL_Y, PANEL_W, 200);
  ctx.restore();

  // 队名 / 状态
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.text;
  ctx.font = `800 32px ${FONT}`;
  ctx.fillText(team.name, x + PAD, PANEL_Y + 34);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 15px ${FONT}`;
  ctx.fillText(
    `${team.players.length} 人 · 共享棋盘 · 目标 ${team.targetCells} 格`,
    x + PAD,
    PANEL_Y + 62
  );

  ctx.textAlign = "right";
  ctx.fillStyle = complete ? COLORS.gold : danger ? COLORS.red : COLORS.muted;
  ctx.font = `700 15px ${FONT}`;
  const status = complete ? "城堡封顶" : danger ? "有吊塔被堵" : "建造中";
  ctx.fillText(status, x + PANEL_W - PAD, PANEL_Y + 34);

  // 完整度进度条
  const barX = x + PAD;
  const barY = PANEL_Y + 82;
  const barW = PANEL_W - PAD * 2;
  roundRect(ctx, barX, barY, barW, 8, 4);
  ctx.fillStyle = "rgba(255,255,255,0.075)";
  ctx.fill();
  if (team.coverage > 0) {
    const fillW = Math.max(4, (barW * team.coverage) / 100);
    roundRect(ctx, barX, barY, fillW, 8, 4);
    ctx.fillStyle = complete ? COLORS.gold : "#5C8DFF";
    ctx.fill();
    ctx.save();
    ctx.shadowColor = complete ? "rgba(255,210,63,0.55)" : "rgba(92,141,255,0.55)";
    ctx.shadowBlur = 12;
    ctx.fillStyle = complete ? COLORS.gold : "#8AB0FF";
    roundRect(ctx, barX + fillW - 6, barY - 1, 6, 10, 3);
    ctx.fill();
    ctx.restore();
  }

  const boardX = isLeft ? x + PAD : x + PAD + SIDE_W + SIDE_GAP;
  const sideX = isLeft ? boardX + BOARD_W + SIDE_GAP : x + PAD;

  drawBoard(ctx, snap, team, boardX, BOARD_Y, now);
  drawSideStats(ctx, team, sideX, BOARD_Y);
  drawPlayerStrip(ctx, snap, team, x + PAD, STRIP_Y);
}

function drawBoard(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  bx: number,
  by: number,
  now: number
): void {
  const board = team.board ?? [];
  const active = team.active ?? [];

  // 外框
  roundRect(ctx, bx - 7, by - 7, BOARD_W + 14, BOARD_H + 14, 18);
  ctx.fillStyle = "rgba(3,5,12,0.92)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.save();
  roundRect(ctx, bx, by, BOARD_W, BOARD_H, 12);
  ctx.clip();

  // 夜空背景
  const sky = ctx.createLinearGradient(bx, by, bx, by + BOARD_H);
  sky.addColorStop(0, "#080D1D");
  sky.addColorStop(0.42, "#070B17");
  sky.addColorStop(1, "#0A0E1A");
  ctx.fillStyle = sky;
  ctx.fillRect(bx, by, BOARD_W, BOARD_H);

  // 星星只画在城堡上方的天空
  for (const star of STARS) {
    const sx = bx + star.x * BOARD_W;
    const sy = by + star.y * BOARD_H;
    if (sy > by + 8 * CELL) continue;
    const twinkle = 0.35 + 0.4 * Math.sin(now / 1100 + star.phase);
    ctx.globalAlpha = twinkle;
    ctx.fillStyle = "#DCE6FF";
    ctx.beginPath();
    ctx.arc(sx, sy, star.r * 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 蓝图：空目标格用半透明材质 + 外轮廓提示
  for (let y = 0; y < BOARD_HEIGHT; y++) {
    for (let x = 0; x < BOARD_WIDTH; x++) {
      const region = maskRegion(x, y);
      if (region === REGION.EMPTY) continue;
      if (board[y * BOARD_WIDTH + x]) continue;
      drawBlueprintCell(ctx, bx, by, x, y, region);
    }
  }

  // 网格
  ctx.strokeStyle = COLORS.boardLine;
  ctx.lineWidth = 1;
  for (let col = 1; col < BOARD_WIDTH; col++) {
    const gx = Math.round(bx + col * CELL) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, by);
    ctx.lineTo(gx, by + BOARD_H);
    ctx.stroke();
  }
  for (let row = 1; row < BOARD_HEIGHT; row++) {
    const gy = Math.round(by + row * CELL) + 0.5;
    ctx.beginPath();
    ctx.moveTo(bx, gy);
    ctx.lineTo(bx + BOARD_W, gy);
    ctx.stroke();
  }

  // 已落定的格子
  for (let y = 0; y < BOARD_HEIGHT; y++) {
    for (let x = 0; x < BOARD_WIDTH; x++) {
      const value = board[y * BOARD_WIDTH + x];
      if (!value) continue;
      const region = maskRegion(x, y);
      if (region !== REGION.EMPTY) {
        drawCastleCell(ctx, bx, by, x, y, region, value, board);
      } else {
        drawWasteCell(ctx, bx, by, x, y, value);
      }
    }
  }

  drawCastleDetails(ctx, bx, by, board, now);
  drawGhostPieces(ctx, active, bx, by);
  drawActivePieces(ctx, active, bx, by);

  // 队伍完成时给棋盘加一层金色氛围
  if (team.complete) {
    const glow = ctx.createRadialGradient(
      bx + BOARD_W / 2,
      by + BOARD_H / 2,
      40,
      bx + BOARD_W / 2,
      by + BOARD_H / 2,
      BOARD_W * 0.7
    );
    glow.addColorStop(0, "rgba(255,210,63,0)");
    glow.addColorStop(1, "rgba(255,210,63,0.16)");
    ctx.fillStyle = glow;
    ctx.fillRect(bx, by, BOARD_W, BOARD_H);
  }

  ctx.restore();

  // 吊塔标记画在棋盘外，避免被 clip 裁掉
  drawCranes(ctx, snap, team, bx, by);

  // 吊塔色条：让玩家一眼知道自己的出生列（3 格宽，正好覆盖一座塔顶）
  for (const player of team.players) {
    const column = spawnColumnFor(player.slot, snap.teamSize);
    const px = bx + (column - 1) * CELL;
    ctx.fillStyle = hexToRgba(player.blocked ? COLORS.red : player.color, player.connected ? 0.92 : 0.25);
    roundRect(ctx, px, by - 9, CELL * 3, 3, 1.5);
    ctx.fill();
  }
}

function drawBlueprintCell(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  x: number,
  y: number,
  region: Region
): void {
  const material = MATERIALS[region];
  const px = bx + x * CELL;
  const py = by + y * CELL;

  ctx.fillStyle = hexToRgba(material.fill, region === REGION.ROOF ? 0.11 : 0.065);
  ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);

  // 只在城堡外轮廓画亮边，内部保持干净
  ctx.strokeStyle =
    region === REGION.ROOF ? "rgba(120,162,255,0.24)" : "rgba(232,206,155,0.20)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (!isCastleCell(x - 1, y)) {
    ctx.moveTo(px + 0.5, py);
    ctx.lineTo(px + 0.5, py + CELL);
  }
  if (!isCastleCell(x + 1, y)) {
    ctx.moveTo(px + CELL - 0.5, py);
    ctx.lineTo(px + CELL - 0.5, py + CELL);
  }
  if (!isCastleCell(x, y - 1)) {
    ctx.moveTo(px, py + 0.5);
    ctx.lineTo(px + CELL, py + 0.5);
  }
  if (!isCastleCell(x, y + 1)) {
    ctx.moveTo(px, py + CELL - 0.5);
    ctx.lineTo(px + CELL, py + CELL - 0.5);
  }
  ctx.stroke();

  // 屋顶格加一条淡淡的瓦片线，让空蓝图也能看出材质
  if (region === REGION.ROOF) {
    ctx.strokeStyle = "rgba(140,180,255,0.10)";
    ctx.beginPath();
    ctx.moveTo(px + 3, py + CELL - 4);
    ctx.lineTo(px + CELL - 4, py + 3);
    ctx.stroke();
  }
}

function drawCastleCell(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  x: number,
  y: number,
  region: Region,
  value: number,
  board: number[]
): void {
  const material = MATERIALS[region];
  const player = ROSTER[value - 1] ?? ROSTER[0];
  const px = bx + x * CELL;
  const py = by + y * CELL;
  const inset = 1;
  const w = CELL - inset * 2;

  roundRect(ctx, px + inset, py + inset, w, w, 3);
  ctx.fillStyle = material.fill;
  ctx.fill();

  // 顶部高光 / 底部暗边
  ctx.fillStyle = material.top;
  ctx.fillRect(px + 3, py + 2, CELL - 6, 2);
  ctx.fillStyle = material.bottom;
  ctx.fillRect(px + 3, py + CELL - 5, CELL - 6, 3);

  // 暴露在外的顶边加深，像素城堡的轮廓更清楚
  if (!isCastleCell(x, y - 1)) {
    ctx.fillStyle = "rgba(10,14,24,0.35)";
    ctx.fillRect(px + 2, py + 1, CELL - 4, 2);
  }

  if (region === REGION.WALL) {
    // 砖缝
    ctx.strokeStyle = material.accent;
    ctx.lineWidth = 1;
    const jointX = (x + y) % 2 === 0 ? px + CELL * 0.36 : px + CELL * 0.64;
    ctx.beginPath();
    ctx.moveTo(px + 2, py + CELL * 0.55);
    ctx.lineTo(px + CELL - 2, py + CELL * 0.55);
    ctx.moveTo(jointX, py + CELL * 0.55);
    ctx.lineTo(jointX, py + CELL - 3);
    ctx.stroke();
  } else if (region === REGION.ROOF) {
    // 瓦片斜线
    ctx.strokeStyle = material.accent;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px + 3, py + CELL - 6);
    ctx.lineTo(px + CELL - 6, py + 3);
    ctx.moveTo(px + CELL * 0.55, py + CELL - 4);
    ctx.lineTo(px + CELL - 4, py + CELL * 0.55);
    ctx.stroke();
  } else if (region === REGION.GOLD) {
    ctx.save();
    ctx.shadowColor = "rgba(255,210,63,0.7)";
    ctx.shadowBlur = 8;
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.beginPath();
    ctx.arc(px + CELL / 2, py + CELL / 2, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 玩家色的底部小条：城堡是石头，但能看出这块是谁砌的
  ctx.fillStyle = hexToRgba(player.color, 0.9);
  roundRect(ctx, px + 4, py + CELL - 4, CELL - 8, 2.2, 1.1);
  ctx.fill();
}

function drawWasteCell(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  x: number,
  y: number,
  value: number
): void {
  const player = ROSTER[value - 1] ?? ROSTER[0];
  const px = bx + x * CELL;
  const py = by + y * CELL;

  roundRect(ctx, px + 1, py + 1, CELL - 2, CELL - 2, 3);
  ctx.fillStyle = "#454B60";
  ctx.fill();
  ctx.fillStyle = "#5A627A";
  ctx.fillRect(px + 3, py + 2, CELL - 6, 2);
  ctx.fillStyle = "#2E3344";
  ctx.fillRect(px + 3, py + CELL - 5, CELL - 6, 3);

  // 裂纹
  ctx.strokeStyle = "rgba(14,18,28,0.65)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px + 5, py + 6);
  ctx.lineTo(px + CELL - 8, py + CELL - 7);
  ctx.moveTo(px + CELL - 9, py + 9);
  ctx.lineTo(px + 9, py + CELL - 9);
  ctx.stroke();

  // 玩家色小点：看得出是谁堆的废料
  ctx.fillStyle = hexToRgba(player.color, 0.65);
  ctx.beginPath();
  ctx.arc(px + CELL - 7, py + 7, 2.2, 0, Math.PI * 2);
  ctx.fill();
}

function drawCastleDetails(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  board: number[],
  now: number
): void {
  const filled = (x: number, y: number): boolean =>
    x >= 0 && x < BOARD_WIDTH && y >= 0 && y < BOARD_HEIGHT && board[y * BOARD_WIDTH + x] !== 0;

  // 窗户
  for (const window of CASTLE_WINDOWS) {
    if (!filled(window.x, window.y)) continue;
    const px = bx + window.x * CELL;
    const py = by + window.y * CELL;
    ctx.save();
    ctx.fillStyle = "rgba(16,26,52,0.9)";
    archRect(ctx, px + 7, py + 6, CELL - 14, CELL - 12, 5);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,210,63,0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(120,170,255,0.45)";
    ctx.fillRect(px + CELL / 2 - 0.5, py + 8, 1, CELL - 16);
    ctx.restore();
  }

  // 城门：三格都填上后才画，避免半截门
  let gateFilled = true;
  for (let y = CASTLE_GATE.y0; y <= CASTLE_GATE.y1; y++) {
    for (let x = CASTLE_GATE.x0; x <= CASTLE_GATE.x1; x++) {
      if (!filled(x, y)) gateFilled = false;
    }
  }
  if (gateFilled) {
    const gx = bx + CASTLE_GATE.x0 * CELL;
    const gy = by + CASTLE_GATE.y0 * CELL;
    const gw = (CASTLE_GATE.x1 - CASTLE_GATE.x0 + 1) * CELL;
    const gh = (CASTLE_GATE.y1 - CASTLE_GATE.y0 + 1) * CELL;

    ctx.save();
    ctx.fillStyle = "rgba(9,14,28,0.94)";
    archRect(ctx, gx + 5, gy + 4, gw - 10, gh - 4, 22);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,210,63,0.7)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.strokeStyle = "rgba(255,210,63,0.28)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const lx = gx + 5 + ((gw - 10) * i) / 5;
      ctx.beginPath();
      ctx.moveTo(lx, gy + 8);
      ctx.lineTo(lx, gy + gh - 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 塔顶旗帜
  for (const flag of CASTLE_FLAGS) {
    if (!filled(flag.x, flag.y + 1)) continue;
    const px = bx + flag.x * CELL + CELL / 2;
    const baseY = by + (flag.y + 1) * CELL - 1;
    const topY = by + flag.y * CELL + 3;
    ctx.save();
    ctx.strokeStyle = "rgba(230,235,255,0.75)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, baseY);
    ctx.lineTo(px, topY);
    ctx.stroke();

    const wave = Math.sin(now / 260 + flag.x) * 2;
    ctx.fillStyle = flag.color;
    ctx.beginPath();
    ctx.moveTo(px + 1, topY);
    ctx.lineTo(px + 15 + wave, topY + 4);
    ctx.lineTo(px + 1, topY + 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawCranes(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  bx: number,
  by: number
): void {
  for (const player of team.players) {
    const column = spawnColumnFor(player.slot, snap.teamSize);
    const cx = bx + column * CELL + CELL / 2;
    ctx.fillStyle = hexToRgba(player.blocked ? COLORS.red : player.color, 0.9);
    ctx.beginPath();
    ctx.moveTo(cx, by - 2);
    ctx.lineTo(cx - 5, by - 9);
    ctx.lineTo(cx + 5, by - 9);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.10;
    ctx.fillRect(cx - 0.5, by, 1, CELL * 1.4);
    ctx.globalAlpha = 1;
  }
}

function drawGhostPieces(
  ctx: CanvasRenderingContext2D,
  active: readonly ActivePieceState[],
  bx: number,
  by: number
): void {
  for (const piece of active) {
    const player = ROSTER[piece.colorIndex] ?? ROSTER[0];
    for (const cell of piece.ghost) {
      const px = bx + cell.x * CELL;
      const py = by + cell.y * CELL;
      ctx.fillStyle = hexToRgba(player.color, 0.08);
      roundRect(ctx, px + 2, py + 2, CELL - 4, CELL - 4, 4);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(player.color, 0.42);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

function drawActivePieces(
  ctx: CanvasRenderingContext2D,
  active: readonly ActivePieceState[],
  bx: number,
  by: number
): void {
  for (const piece of active) {
    const player = ROSTER[piece.colorIndex] ?? ROSTER[0];
    for (const cell of piece.cells) {
      drawGlowBlock(
        ctx,
        bx + cell.x * CELL,
        by + cell.y * CELL,
        CELL,
        player.color,
        isCastleCell(cell.x, cell.y)
      );
    }
  }
}

function drawGlowBlock(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  onTarget: boolean
): void {
  const pad = 2;
  const w = size - pad * 2;

  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  roundRect(ctx, x + pad, y + pad, w, w, 5);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = "rgba(255,255,255,0.92)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,0.28)";
  roundRect(ctx, x + pad + 2, y + pad + 2, w - 4, 3, 2);
  ctx.fill();

  if (onTarget) {
    ctx.fillStyle = COLORS.gold;
    ctx.beginPath();
    ctx.arc(x + size - 6, y + 6, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSideStats(
  ctx: CanvasRenderingContext2D,
  team: TeamState,
  sideX: number,
  boardY: number
): void {
  const centerX = sideX + SIDE_W / 2;
  const donutY = boardY + 112;
  const radius = 62;
  const thickness = 14;
  const coverage = clamp(team.coverage, 0, 100);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 14px ${FONT}`;
  ctx.fillText("城堡完整度", centerX, boardY + 18);

  // 圆环底
  ctx.beginPath();
  ctx.arc(centerX, donutY, radius, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = thickness;
  ctx.stroke();

  if (coverage > 0) {
    ctx.beginPath();
    ctx.arc(centerX, donutY, radius, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * coverage) / 100);
    ctx.strokeStyle = team.complete ? COLORS.gold : "#6E9BFF";
    ctx.lineWidth = thickness;
    ctx.lineCap = "round";
    ctx.save();
    ctx.shadowColor = team.complete ? "rgba(255,210,63,0.55)" : "rgba(110,155,255,0.45)";
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.restore();
    ctx.lineCap = "butt";
  }

  const coverageText = coverage >= 100 ? "100" : coverage.toFixed(1);
  ctx.fillStyle = team.complete ? COLORS.gold : COLORS.text;
  ctx.font = `800 ${coverageText.length > 4 ? 32 : 40}px ${NUMBER_FONT}`;
  const coverageWidth = ctx.measureText(coverageText).width;
  ctx.fillText(coverageText, centerX - 4, donutY - 2);
  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.muted;
  ctx.font = `700 16px ${NUMBER_FONT}`;
  ctx.fillText("%", centerX + coverageWidth / 2 - 2, donutY + 4);

  const stats: { label: string; value: string; color: string }[] = [
    {
      label: "正确砖块",
      value: `${team.correctCells}`,
      color: COLORS.text,
    },
    {
      label: "废料砖块",
      value: `${team.wasteCells}`,
      color: team.wasteCells > 0 ? COLORS.red : COLORS.muted,
    },
    {
      label: "剩余目标",
      value: `${Math.max(0, team.targetCells - team.correctCells)}`,
      color: COLORS.muted,
    },
  ];

  const startY = boardY + 226;
  stats.forEach((stat, index) => {
    const y = startY + index * 48;
    ctx.textAlign = "left";
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 13px ${FONT}`;
    ctx.fillText(stat.label, sideX + 6, y);
    ctx.textAlign = "right";
    ctx.fillStyle = stat.color;
    ctx.font = `700 26px ${NUMBER_FONT}`;
    ctx.fillText(stat.value, sideX + SIDE_W - 6, y);
    ctx.strokeStyle = "rgba(255,255,255,0.055)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sideX + 6, y + 18);
    ctx.lineTo(sideX + SIDE_W - 6, y + 18);
    ctx.stroke();
  });

  const totalCells = team.correctCells + team.wasteCells;
  const accuracy = totalCells === 0 ? 100 : Math.round((team.correctCells / totalCells) * 100);
  const accuracyY = boardY + 400;
  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 13px ${FONT}`;
  ctx.fillText("落砖精准度", sideX + 6, accuracyY);
  ctx.textAlign = "right";
  ctx.fillStyle = accuracy >= 80 ? COLORS.green : accuracy >= 60 ? COLORS.gold : COLORS.red;
  ctx.font = `700 24px ${NUMBER_FONT}`;
  ctx.fillText(`${accuracy}%`, sideX + SIDE_W - 6, accuracyY);

  ctx.textAlign = "center";
  ctx.fillStyle = team.complete ? COLORS.gold : COLORS.muted;
  ctx.font = `600 13px ${FONT}`;
  ctx.fillText(
    team.complete ? "完整城堡 · 封顶！" : `目标 ${team.targetCells} 格`,
    centerX,
    boardY + 458
  );
}

function drawPlayerStrip(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  x: number,
  y: number
): void {
  const players = [...team.players].sort((a, b) => a.slot - b.slot);
  if (players.length === 0) {
    ctx.textAlign = "left";
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 16px ${FONT}`;
    ctx.fillText("等待玩家加入…", x, y + 26);
    return;
  }

  const gap = 8;
  const chipW = (PANEL_W - PAD * 2 - gap * (players.length - 1)) / players.length;
  const chipH = STRIP_H;

  players.forEach((player, index) => {
    const cx = x + index * (chipW + gap);
    const cy = y;
    const blocked = player.blocked;
    const offline = !player.connected;

    roundRect(ctx, cx, cy, chipW, chipH, 12);
    ctx.fillStyle = blocked ? "rgba(70,22,30,0.55)" : COLORS.panel2;
    ctx.fill();
    ctx.strokeStyle = blocked
      ? "rgba(255,90,95,0.6)"
      : hexToRgba(player.color, offline ? 0.14 : 0.34);
    ctx.lineWidth = blocked ? 1.8 : 1.2;
    ctx.stroke();

    // 名字 + 色点
    ctx.beginPath();
    ctx.arc(cx + 14, cy + 18, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = player.color;
    ctx.fill();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = offline ? "rgba(244,246,255,0.42)" : COLORS.text;
    ctx.font = `700 15px ${FONT}`;
    ctx.fillText(player.name, cx + 26, cy + 18);

    // 状态标签
    if (offline) {
      ctx.textAlign = "right";
      ctx.fillStyle = COLORS.red;
      ctx.font = `600 10px ${FONT}`;
      ctx.fillText("掉线", cx + chipW - 9, cy + 15);
    } else if (blocked) {
      ctx.textAlign = "right";
      ctx.fillStyle = COLORS.red;
      ctx.font = `700 10px ${FONT}`;
      ctx.fillText("被堵", cx + chipW - 9, cy + 15);
    }

    // 统计
    ctx.textAlign = "left";
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 11.5px ${FONT}`;
    ctx.fillText(`城堡 ${player.correctCells} · 废料 ${player.wasteCells}`, cx + 12, cy + 45);
    ctx.fillStyle = "rgba(141,150,178,0.78)";
    ctx.font = `500 10.5px ${FONT}`;
    ctx.fillText(`完美 ${player.perfectBricks} · 屋顶 ${player.roofCells}`, cx + 12, cy + 65);

    // 下一块：放在右上角，避免和下面两行统计打架
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(141,150,178,0.75)";
    ctx.font = `500 9.5px ${FONT}`;
    ctx.fillText("下一块", cx + chipW - 8, cy + 12);
    drawMiniPiece(ctx, player.nextKey, cx + chipW - 24, cy + 30, 5, player.color);
  });
}

function drawMiniPiece(
  ctx: CanvasRenderingContext2D,
  key: PlayerState["nextKey"],
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  const state = SHAPES[key][0];
  const w = state.w * size;
  const h = state.h * size;
  const ox = cx - w / 2;
  const oy = cy - h / 2;
  for (const cell of state.cells) {
    roundRect(ctx, ox + cell.x * size + 1, oy + cell.y * size + 1, size - 2, size - 2, 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

function drawEvents(ctx: CanvasRenderingContext2D, snap: GameSnapshot): void {
  const byTeam: LastEvent[][] = [[], []];
  for (const event of snap.events) {
    const age = snap.tick - event.at;
    if (age < 0 || age > 90) continue;
    byTeam[event.team].push(event);
  }

  for (let team = 0; team < 2; team++) {
    const events = byTeam[team].slice(-3);
    const centerX = team === 0 ? LEFT_X + PANEL_W / 2 : RIGHT_X + PANEL_W / 2;
    events.forEach((event, index) => {
      const age = snap.tick - event.at;
      const alpha = 1 - age / 90;
      const y = BOARD_Y + 26 + index * 44;
      const color =
        event.kind === "blocked"
          ? COLORS.red
          : event.kind === "perfect"
            ? event.color ?? COLORS.gold
            : COLORS.gold;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `800 17px ${FONT}`;
      const textW = ctx.measureText(event.text).width;
      const pillW = Math.min(PANEL_W - 80, textW + 36);
      roundRect(ctx, centerX - pillW / 2, y - 17, pillW, 34, 17);
      ctx.fillStyle = "rgba(8,11,20,0.88)";
      ctx.fill();
      ctx.strokeStyle = hexToRgba(color, 0.7);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      ctx.fillText(event.text, centerX, y + 1);
      ctx.restore();
    });
  }
}

function drawVs(ctx: CanvasRenderingContext2D): void {
  const barX = VS_X + 24;
  const barY = 200;
  const barW = 56;
  const barH = 816;
  roundRect(ctx, barX, barY, barW, barH, 28);
  const g = ctx.createLinearGradient(0, barY, 0, barY + barH);
  g.addColorStop(0, "rgba(255,255,255,0.10)");
  g.addColorStop(0.5, "rgba(255,255,255,0.045)");
  g.addColorStop(1, "rgba(255,210,63,0.10)");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 18;
  ctx.fillStyle = COLORS.text;
  ctx.font = `900 62px ${NUMBER_FONT}`;
  ctx.fillText("VS", VS_X + VS_W / 2, 540);
  ctx.restore();

  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.fillRect(VS_X + VS_W / 2 - 1, 610, 2, 120);
}

function drawOvertimeBanner(ctx: CanvasRenderingContext2D): void {
  const text = "同分！加时 30 秒 · 先补上一块城堡砖的队伍获胜";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 22px ${FONT}`;
  const w = ctx.measureText(text).width + 56;
  roundRect(ctx, CANVAS_W / 2 - w / 2, 1040, w, 38, 19);
  ctx.fillStyle = "rgba(255,210,63,0.13)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,210,63,0.45)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = COLORS.gold;
  ctx.fillText(text, CANVAS_W / 2, 1059);
}

function drawCountdown(ctx: CanvasRenderingContext2D, countdown: number): void {
  ctx.fillStyle = "rgba(4,6,14,0.55)";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.save();
  ctx.shadowColor = "rgba(255,210,63,0.55)";
  ctx.shadowBlur = 40;
  ctx.fillStyle = COLORS.text;
  ctx.font = `900 220px ${NUMBER_FONT}`;
  ctx.fillText(String(Math.max(1, countdown)), CANVAS_W / 2, 500);
  ctx.restore();

  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 26px ${FONT}`;
  ctx.fillText("准备建造", CANVAS_W / 2, 650);
}

function drawBottomMessage(ctx: CanvasRenderingContext2D, snap: GameSnapshot): void {
  if (snap.overtime) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(141,150,178,0.9)";
  ctx.font = `500 19px ${FONT}`;
  ctx.fillText(snap.message, CANVAS_W / 2, 1057);
}

function maskRegion(x: number, y: number): Region {
  return castleRegionAt(x, y);
}

function timeLeft(snap: GameSnapshot): number {
  return Math.max(0, snap.timeLeftMs);
}

function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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

function archRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
