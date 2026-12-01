import { LANE_GAP, LANE_WIDTH, laneStart, ROSTER, type GameSnapshot, type TeamState } from "../../shared/types.js";
import { SHAPES } from "../../shared/tetromino.js";

const CANVAS_W = 1920;
const CANVAS_H = 1080;

const PANEL_Y = 124;
const PANEL_H = 892;
const PANEL_W = 872;
const LEFT_X = 36;
const RIGHT_X = 1012;
const VS_X = 908;
const VS_W = 104;
const PAD = 28;
const BOARD_AREA_Y = PANEL_Y + 88;
const BOARD_AREA_W = PANEL_W - PAD * 2;
const BOARD_AREA_H = 620;
const STRIP_Y = BOARD_AREA_Y + BOARD_AREA_H + 16;
const STRIP_H = 150;

const FONT =
  '"Microsoft YaHei", "PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC", system-ui, sans-serif';
const NUMBER_FONT = '"Bahnschrift", "DIN Alternate", "Consolas", "SFMono-Regular", monospace';

const COLORS = {
  bg: "#070A12",
  panel: "#0F1425",
  panel2: "#141A2E",
  board: "#080B14",
  gap: "#04060C",
  line: "rgba(255,255,255,0.045)",
  text: "#F4F6FF",
  muted: "#8D96B2",
  gold: "#FFD23F",
  red: "#FF5A5F",
  blue: "#3D9BFF",
};

export function drawScene(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot | null,
  now: number
): void {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  drawBackground(ctx);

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
    drawLobbyBackdrop(ctx);
    return;
  }

  drawTeamPanel(ctx, snap, snap.teams[0], LEFT_X, now);
  drawTeamPanel(ctx, snap, snap.teams[1], RIGHT_X, now);
  drawVs(ctx);

  if (snap.phase === "countdown") drawCountdown(ctx, snap.countdown);
  if (snap.phase === "result") {
    ctx.fillStyle = "rgba(4,6,14,0.38)";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  drawLastClear(ctx, snap);
  drawBottomMessage(ctx, snap);
}

function drawBackground(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const glow = ctx.createRadialGradient(960, -180, 40, 960, 520, 1100);
  glow.addColorStop(0, "rgba(90,110,190,0.20)");
  glow.addColorStop(0.55, "rgba(30,38,70,0.08)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  ctx.strokeStyle = "rgba(255,255,255,0.022)";
  ctx.lineWidth = 1;
  for (let x = 0; x < CANVAS_W; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CANVAS_H);
    ctx.stroke();
  }
  for (let y = 0; y < CANVAS_H; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_W, y);
    ctx.stroke();
  }
}

function drawHeader(ctx: CanvasRenderingContext2D, snap: GameSnapshot, now: number): void {
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText("2026 年会 · 团队竞技", 48, 38);

  ctx.fillStyle = COLORS.text;
  ctx.font = `800 38px ${FONT}`;
  ctx.fillText("羊羊方块总动员", 48, 76);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 17px ${FONT}`;
  ctx.fillText(
    `每队 ${snap.teamSize} 人 · 共享棋盘 · 任意一整行填满就消行`,
    48,
    108
  );

  // 中央计时器
  const pillW = 220;
  const pillX = CANVAS_W / 2 - pillW / 2;
  roundRect(ctx, pillX, 30, pillW, 64, 20);
  ctx.fillStyle = "rgba(18,24,44,0.95)";
  ctx.fill();
  ctx.strokeStyle =
    timeLeft(snap) <= 30_000 ? "rgba(255,90,95,0.8)" : "rgba(255,255,255,0.10)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = timeLeft(snap) <= 30_000 ? COLORS.red : COLORS.text;
  ctx.font = `700 40px ${NUMBER_FONT}`;
  ctx.fillText(formatClock(timeLeft(snap)), CANVAS_W / 2, 63);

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
        ? "比赛进行中"
        : snap.phase === "result"
          ? "比赛结束"
          : "等待加入";
  ctx.fillText(status, CANVAS_W - 48, 84);

  // 最后 30 秒的呼吸感（now 用于让主循环保持 60fps 重绘）
  if (snap.phase === "playing" && timeLeft(snap) <= 30_000) {
    const pulse = 0.35 + 0.25 * Math.sin(now / 160);
    ctx.fillStyle = `rgba(255,90,95,${pulse})`;
    ctx.fillRect(0, CANVAS_H - 4, CANVAS_W, 4);
  }
}

function drawLobbyBackdrop(ctx: CanvasRenderingContext2D): void {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(244,246,255,0.08)";
  ctx.font = `800 120px ${FONT}`;
  ctx.fillText("READY", CANVAS_W / 2, CANVAS_H / 2 - 40);
  ctx.font = `600 22px ${FONT}`;
  ctx.fillStyle = COLORS.muted;
  ctx.fillText("扫码加入，凑齐两队人数后开始", CANVAS_W / 2, CANVAS_H / 2 + 60);
}

function drawTeamPanel(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  x: number,
  now: number
): void {
  const board = team.board;
  const active = team.active ?? [];
  const danger = board
    ? board.slice(0, snap.boardWidth * 4).some((v) => v !== 0)
    : false;

  // 面板底
  roundRect(ctx, x, PANEL_Y, PANEL_W, PANEL_H, 26);
  ctx.fillStyle = COLORS.panel;
  ctx.fill();
  ctx.strokeStyle = danger
    ? `rgba(255,90,95,${0.55 + 0.25 * Math.sin(now / 130)})`
    : "rgba(255,255,255,0.075)";
  ctx.lineWidth = danger ? 3 : 2;
  ctx.stroke();

  // 队伍色顶部高光
  const tint = ctx.createLinearGradient(x, PANEL_Y, x, PANEL_Y + 180);
  tint.addColorStop(0, hexToRgba(team.color, 0.20));
  tint.addColorStop(1, hexToRgba(team.color, 0));
  ctx.save();
  roundRect(ctx, x + 2, PANEL_Y + 2, PANEL_W - 4, 180, 24);
  ctx.clip();
  ctx.fillStyle = tint;
  ctx.fillRect(x, PANEL_Y, PANEL_W, 180);
  ctx.restore();

  // 队名 / 总分（队伍没有颜色，队名用白色，玩家色只在方块和队员条上）
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.text;
  ctx.font = `800 30px ${FONT}`;
  ctx.fillText(team.name, x + PAD, PANEL_Y + 34);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 15px ${FONT}`;
  ctx.fillText(
    `${team.size} 人 · ${team.score.toLocaleString("en-US")} 分`,
    x + PAD,
    PANEL_Y + 64
  );

  ctx.textAlign = "right";
  ctx.fillStyle = COLORS.text;
  ctx.font = `700 46px ${NUMBER_FONT}`;
  ctx.fillText(team.score.toLocaleString("en-US"), x + PANEL_W - PAD, PANEL_Y + 44);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 14px ${FONT}`;
  ctx.fillText("团队总分", x + PANEL_W - PAD, PANEL_Y + 72);

  // 棋盘
  const boardAreaX = x + PAD;
  const cell = Math.max(
    10,
    Math.floor(Math.min(BOARD_AREA_W / snap.boardWidth, BOARD_AREA_H / snap.boardHeight))
  );
  const boardW = cell * snap.boardWidth;
  const boardH = cell * snap.boardHeight;
  const bx = boardAreaX + Math.floor((BOARD_AREA_W - boardW) / 2);
  const by = BOARD_AREA_Y + Math.floor((BOARD_AREA_H - boardH) / 2);

  drawBoardFrame(ctx, snap, team, bx, by, boardW, boardH, cell);

  if (board) {
    drawStaticCells(ctx, snap, team, board, bx, by, cell);
    drawActiveCells(ctx, team, active, bx, by, cell);
    drawLaneMarkers(ctx, team, bx, by, cell);
  }

  // 底部玩家条
  drawPlayerStrip(ctx, snap, team, x + PAD, STRIP_Y, BOARD_AREA_W, cell);
}

function drawBoardFrame(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  bx: number,
  by: number,
  boardW: number,
  boardH: number,
  cell: number
): void {
  roundRect(ctx, bx - 6, by - 6, boardW + 12, boardH + 12, 16);
  ctx.fillStyle = "rgba(3,5,12,0.9)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.save();
  roundRect(ctx, bx, by, boardW, boardH, 10);
  ctx.clip();

  ctx.fillStyle = COLORS.board;
  ctx.fillRect(bx, by, boardW, boardH);

  // 车道淡色底 + 隔离带深槽
  for (let slot = 0; slot < snap.teamSize; slot++) {
    const player = team.players.find((p) => p.slot === slot);
    const color = player ? player.color : "rgba(255,255,255,0.12)";
    const lx = bx + laneStart(slot) * cell;
    ctx.fillStyle = hexToRgba(color, 0.055);
    ctx.fillRect(lx, by, LANE_WIDTH * cell, boardH);
  }
  if (LANE_GAP > 0) {
    for (let col = LANE_WIDTH; col < snap.boardWidth; col += LANE_WIDTH + LANE_GAP) {
      const gx = bx + col * cell;
      ctx.fillStyle = COLORS.gap;
      ctx.fillRect(gx, by, LANE_GAP * cell, boardH);
      ctx.strokeStyle = "rgba(255,255,255,0.055)";
      ctx.setLineDash([cell * 0.2, cell * 0.35]);
      ctx.beginPath();
      ctx.moveTo(gx + (LANE_GAP * cell) / 2, by);
      ctx.lineTo(gx + (LANE_GAP * cell) / 2, by + boardH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // 网格
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 1;
  for (let col = 1; col < snap.boardWidth; col++) {
    const gx = Math.round(bx + col * cell) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, by);
    ctx.lineTo(gx, by + boardH);
    ctx.stroke();
  }
  for (let row = 1; row < snap.boardHeight; row++) {
    const gy = Math.round(by + row * cell) + 0.5;
    ctx.beginPath();
    ctx.moveTo(bx, gy);
    ctx.lineTo(bx + boardW, gy);
    ctx.stroke();
  }
  ctx.restore();

  // 外框
  roundRect(ctx, bx - 6, by - 6, boardW + 12, boardH + 12, 16);
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawStaticCells(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  board: number[],
  bx: number,
  by: number,
  cell: number
): void {
  for (let y = 0; y < snap.boardHeight; y++) {
    const base = y * snap.boardWidth;
    for (let x = 0; x < snap.boardWidth; x++) {
      const value = board[base + x];
      if (!value) continue;
      const color = ROSTER[value - 1]?.color ?? "#8D96B2";
      drawBlock(ctx, bx + x * cell, by + y * cell, cell, color, false);
    }
  }
}

function drawActiveCells(
  ctx: CanvasRenderingContext2D,
  team: TeamState,
  active: NonNullable<TeamState["active"]>,
  bx: number,
  by: number,
  cell: number
): void {
  for (const piece of active) {
    const color = ROSTER[piece.colorIndex]?.color ?? team.color;
    for (const c of piece.cells) {
      drawBlock(ctx, bx + c.x * cell, by + c.y * cell, cell, color, true);
    }
  }
}

function drawLaneMarkers(
  ctx: CanvasRenderingContext2D,
  team: TeamState,
  bx: number,
  by: number,
  cell: number
): void {
  for (const player of team.players) {
    const x = bx + laneStart(player.slot) * cell;
    const w = LANE_WIDTH * cell;
    ctx.fillStyle = hexToRgba(player.color, 0.9);
    roundRect(ctx, x + 2, by - 9, w - 4, 5, 3);
    ctx.fill();
  }
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  active: boolean
): void {
  const pad = Math.max(1, Math.floor(size * 0.07));
  const w = size - pad * 2;
  const r = Math.max(2, Math.floor(size * 0.2));

  if (active) {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = Math.max(6, size * 0.35);
  }

  roundRect(ctx, x + pad, y + pad, w, w, r);
  ctx.fillStyle = color;
  ctx.fill();

  if (active) {
    ctx.restore();
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.lineWidth = Math.max(1.5, size * 0.06);
    ctx.stroke();
  } else if (isDark(color)) {
    ctx.strokeStyle = "rgba(190,200,230,0.45)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 顶部高光 + 底部暗边，让方块有立体感
  ctx.fillStyle = "rgba(255,255,255,0.20)";
  roundRect(ctx, x + pad + 1, y + pad + 1, w - 2, Math.max(2, w * 0.18), r * 0.7);
  ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  roundRect(ctx, x + pad + 1, y + size - pad - Math.max(3, w * 0.2), w - 2, Math.max(3, w * 0.18), r * 0.7);
  ctx.fill();
}

function drawPlayerStrip(
  ctx: CanvasRenderingContext2D,
  snap: GameSnapshot,
  team: TeamState,
  x: number,
  y: number,
  width: number,
  _cell: number
): void {
  const players = [...team.players].sort((a, b) => a.slot - b.slot);
  if (players.length === 0) {
    ctx.textAlign = "left";
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 16px ${FONT}`;
    ctx.fillText("等待玩家加入…", x, y + 26);
    return;
  }

  const rows = players.length <= 6 ? 1 : 2;
  const perRow = Math.ceil(players.length / rows);
  const gap = 8;
  const chipW = (width - gap * (perRow - 1)) / perRow;
  const chipH = rows === 1 ? 92 : 64;

  players.forEach((player, i) => {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const cx = x + col * (chipW + gap);
    const cy = y + row * (chipH + gap);

    roundRect(ctx, cx, cy, chipW, chipH, 12);
    ctx.fillStyle = player.connected ? COLORS.panel2 : "rgba(20,26,46,0.45)";
    ctx.fill();
    ctx.strokeStyle = hexToRgba(player.color, player.connected ? 0.32 : 0.12);
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const dotR = chipH >= 80 ? 7 : 5;
    ctx.beginPath();
    ctx.arc(cx + 16, cy + chipH / 2, dotR, 0, Math.PI * 2);
    ctx.fillStyle = player.color;
    ctx.fill();
    if (isDark(player.color)) {
      ctx.strokeStyle = "rgba(255,255,255,0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = player.connected ? COLORS.text : "rgba(244,246,255,0.4)";
    ctx.font = `700 ${chipH >= 80 ? 16 : 13}px ${FONT}`;
    ctx.fillText(player.name, cx + 30, cy + (chipH >= 80 ? 28 : 18));
    if (player.isBot) {
      const nameWidth = ctx.measureText(player.name).width;
      ctx.fillStyle = "rgba(167,139,250,0.95)";
      ctx.font = `700 ${chipH >= 80 ? 11 : 9}px ${FONT}`;
      ctx.fillText("AI", cx + 34 + nameWidth, cy + (chipH >= 80 ? 28 : 18));
    }

    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 ${chipH >= 80 ? 13 : 11}px ${FONT}`;
    const scoreLine = `${player.score.toLocaleString("en-US")} 分 · ${player.lines} 行`;
    ctx.fillText(scoreLine, cx + 30, cy + (chipH >= 80 ? 52 : 38));

    // 玩家区域右上角：实时延迟
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.font = `700 ${chipH >= 80 ? 11 : 9}px ${FONT}`;
    const latency = player.latencyMs;
    ctx.fillStyle = player.isBot
      ? "rgba(167,139,250,0.95)"
      : latency === undefined
        ? COLORS.muted
        : latency < 80
          ? "#4cd97b"
          : latency < 160
            ? "#ffd23f"
            : "#ff5c7a";
    ctx.fillText(
      player.isBot
        ? "AI"
        : latency === undefined
          ? "— ms"
          : `${latency} ms`,
      cx + chipW - 10,
      cy + 8
    );

    if (!player.connected) {
      ctx.textAlign = "right";
      ctx.fillStyle = COLORS.red;
      ctx.font = `600 ${chipH >= 80 ? 12 : 10}px ${FONT}`;
      ctx.fillText("掉线", cx + chipW - 10, cy + 14);
    }

    // 下一块缩略图
    drawMiniPiece(ctx, player.nextKey, cx + chipW - (chipH >= 80 ? 28 : 20), cy + chipH / 2, chipH >= 80 ? 8 : 6, player.color);
  });
}

function drawMiniPiece(
  ctx: CanvasRenderingContext2D,
  key: PlayerNextKey,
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
  for (const c of state.cells) {
    roundRect(ctx, ox + c.x * size + 1, oy + c.y * size + 1, size - 2, size - 2, 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

type PlayerNextKey = keyof typeof SHAPES;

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

function drawLastClear(ctx: CanvasRenderingContext2D, snap: GameSnapshot): void {
  const lc = snap.lastClear;
  if (!lc) return;
  const age = snap.tick - lc.at;
  if (age < 0 || age > 45) return;
  const alpha = 1 - age / 45;
  const x = lc.team === 0 ? LEFT_X + PANEL_W / 2 : RIGHT_X + PANEL_W / 2;
  const y = BOARD_AREA_Y + 44;
  const text = `全员 +${lc.points} · ${lc.playerName} +${lc.bonus}`;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 30px ${FONT}`;
  const w = ctx.measureText(text).width + 48;
  roundRect(ctx, x - w / 2, y - 26, w, 52, 16);
  ctx.fillStyle = "rgba(8,11,20,0.85)";
  ctx.fill();
  ctx.strokeStyle = hexToRgba(lc.color, 0.8);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = lc.color;
  ctx.fillText(text, x, y);
  ctx.restore();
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
  ctx.fillText("准备开始", CANVAS_W / 2, 650);
}

function drawBottomMessage(ctx: CanvasRenderingContext2D, snap: GameSnapshot): void {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(141,150,178,0.9)";
  ctx.font = `500 19px ${FONT}`;
  ctx.fillText(snap.message, CANVAS_W / 2, 1057);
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

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function isDark(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const n = parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}
