/**
 * 羊羊方块总动员 · 共享协议类型
 *
 * 核心规则（详见 docs/设计文档.md）：
 * - 两队各 N 人（N = 5～10），每人一条 3 格宽的车道，车道之间空 1 格；
 * - 棋盘宽度 W = N × 3 + (N − 1)，高 20 行；
 * - 车道是开放的：方块可以移动到隔离带、队友车道，只被墙 / 已落定块 / 别人正在下的块挡住；
 * - 任意一整行 W 格填满就消行（隔离带也算格）；
 * - 每人同一时间只操作一个方块，只有左移 / 右移 / 旋转三个操作；
 * - 任意一个人出生格被占满，他的队伍立刻输。
 */

export type TeamId = 0 | 1;

export type GamePhase = "lobby" | "countdown" | "playing" | "result";

/** 简易方块：全部能放进 3×3，去掉 4 格长的 I。 */
export type PieceKey = "O" | "T" | "S" | "Z" | "J" | "L" | "I";

export type Dir = -1 | 0 | 1;

export type PlayerState = {
  id: string;
  name: string;
  color: string;
  /** 在 ROSTER 里的下标，棋盘格子的值 = colorIndex + 1。 */
  colorIndex: number;
  team: TeamId;
  /** 队内第几个（0 开始），决定颜色和车道。 */
  slot: number;
  score: number;
  lines: number;
  /** 最近一次上报的 WebSocket 往返延迟（毫秒）。 */
  latencyMs?: number;
  /** 触发消行的总行数（团队MVP）。 */
  triggeredLines: number;
  /** 落定的总格数（砖块大师）。 */
  cellsPlaced: number;
  /** 自己铺了格子、但由别人补最后一格消掉的行数（黄金搭档）。 */
  assistLines: number;
  /** 成功左右移动 + 旋转次数（操作大师）。 */
  operations: number;
  /** 是否已在房间/手柄页点了准备；所有人准备后主持人才可以开始。 */
  ready: boolean;
  /** 测试/演示用机器人：没有手柄、自动准备、服务端 AI 操作。 */
  isBot?: boolean;
  connected: boolean;
  /** 下一块，显示在大屏玩家条和手柄状态里。 */
  nextKey: PieceKey;
};

export type ActivePieceState = {
  playerId: string;
  team: TeamId;
  colorIndex: number;
  /** 绝对棋盘坐标。 */
  cells: { x: number; y: number }[];
};

export type TeamState = {
  id: TeamId;
  name: string;
  color: string;
  score: number;
  /** 当前队伍人数（大厅里是已入座人数；比赛中是固定的 N）。 */
  size: number;
  players: PlayerState[];
  /** 仅大屏快照带棋盘；手机手柄快照省略，减少 4G 流量。 */
  board?: number[];
  /** 仅大屏快照带正在下落的方块。 */
  active?: ActivePieceState[];
  /** 准备阶段被管理员关闭的空座位（不能再进人）。 */
  closedSlots?: number[];
};

export type LastClear = {
  team: TeamId;
  playerId: string;
  playerName: string;
  color: string;
  /** 本队每个成员这一行拿到的分（消 R 行时 = R × 100）。 */
  points: number;
  /** 触发消除的玩家额外拿到的分（消 R 行时 = R × 50）。 */
  bonus: number;
  rows: number[];
  /** 服务端 tick，用于大屏判断飘字是否还该显示。 */
  at: number;
};

export type MatchResult = {
  winner: TeamId | null;
  reason: "topout" | "time" | "draw";
  /** reason = topout 时，是谁把队伍顶穿的。 */
  loserPlayerId?: string;
  mvp?: {
    playerId: string;
    name: string;
    team: TeamId;
    color: string;
    score: number;
    lines: number;
  };
};

export type GameSnapshot = {
  phase: GamePhase;
  roomId: string;
  tick: number;
  /** 倒计时剩余秒数，仅在 countdown 阶段有意义。 */
  countdown: number;
  /** 本局每队人数 N；大厅阶段是 max(5, 两队当前最大人数)。 */
  teamSize: number;
  laneWidth: number;
  boardWidth: number;
  boardHeight: number;
  minTeamSize: number;
  maxTeamSize: number;
  /** 本局剩余时间（毫秒）。 */
  timeLeftMs: number;
  teams: [TeamState, TeamState];
  message: string;
  detail: string;
  result: MatchResult | null;
  lastClear: LastClear | null;
  elapsedMs: number;
  /** 大厅/结算页用：两队人数相同且都在 min/max 内、且没人掉线时，主持人可以开始。 */
  canStart: boolean;
  /** 机器人总开关（ENABLE_BOTS），大屏据此显示「增加机器人」。 */
  botsEnabled?: boolean;
  /** 当前房间里的机器人数，大屏按钮显示用。 */
  botCount?: number;
  /** 加速下落是否开启（ENABLE_SOFT_DROP），手柄据此显示按钮。 */
  softDropEnabled?: boolean;
};

export type WsClientMessage =
  | { type: "join"; role: "display" | "player"; token?: string; adminToken?: string }
  | { type: "ready"; name?: string }
  | { type: "input"; dir: Dir }
  | { type: "soft-drop"; active: boolean }
  | { type: "ping"; t?: number }
  | { type: "latency"; ms: number }
  | { type: "rotate" }
  | { type: "start" }
  | { type: "reset"; password?: string }
  | { type: "kick"; playerId: string }
  | { type: "move"; playerId: string; team: TeamId; slot: number }
  | { type: "close-seat"; team: TeamId; slot: number; closed: boolean }
  | { type: "add-bot" }
  | { type: "clear-seats" };

export type WsServerMessage =
  | { type: "welcome"; playerId?: string; token?: string; joinUrl: string }
  | { type: "snapshot"; snapshot: GameSnapshot }
  | { type: "error"; message: string }
  | { type: "kicked"; message: string }
  | { type: "pong"; t?: number };

/**
 * 颜色名单：A/B 两队共用同一套。
 * 第 N 个进队的人拿第 N 个颜色，所以 A 队和 B 队都可能有「小红」。
 * 队伍本身没有颜色，只有 A队 / B队 两个名字；手柄靠队伍名 pill + 玩家色区别人。
 * 小黑在深色背景上偏暗，渲染时会额外描一圈浅色边。
 */
export const ROSTER = [
  { name: "小红", color: "#FF5A5F" },
  { name: "小黄", color: "#FFD23F" },
  { name: "小蓝", color: "#3D9BFF" },
  { name: "小白", color: "#F4F4F8" },
  { name: "小绿", color: "#4CD97B" },
  { name: "小灰", color: "#9AA3B5" },
  { name: "小粉", color: "#FF7AD9" },
  { name: "小橙", color: "#FF9F1C" },
  { name: "小黑", color: "#3A3F55" },
  { name: "小青", color: "#22D3EE" },
] as const;

export const TEAMS = [
  // 队伍没有颜色：两队都用同一个中性灰，只靠 A队 / B队 名字区分。
  { id: 0 as const, name: "A队", color: "#8D96B2" },
  { id: 1 as const, name: "B队", color: "#8D96B2" },
] as const;

/** 每名玩家车道宽度；隔离格并入车道，每条车道 4 格。 */
export const LANE_WIDTH = 4;
/** 棋盘可见行数。 */
export const BOARD_HEIGHT = 20;
/** 独立隔离带宽度；已并入车道，保留常量给渲染用。 */
export const LANE_GAP = 0;
export const MIN_TEAM_SIZE = 5;
export const MAX_TEAM_SIZE = 10;
export const TICK_RATE = 60;
export const TICK_MS = 1000 / TICK_RATE;
export const COUNTDOWN_SECONDS = 3;
/** 单轮 5:00，到时间强制结算；同分直接平局，不加时。 */
export const MATCH_TIME_MS = 300_000;
/** 比赛阶段大屏广播频率；选手手柄只需要低频状态。 */
export const DISPLAY_SNAPSHOT_EVERY_TICKS = 2;
export const PLAYER_SNAPSHOT_EVERY_TICKS = 6;

/**
 * 计分（老板确认的规则）：
 * - 每消一行，本队所有成员 +100；
 * - 触发这一行消除的玩家再额外 +50；
 * - 一次消 R 行就按 R 次结算（例如消 2 行：全员 +200，触发者再 +100）；
 * - 游戏结束后按个人得分倒排（同分并列）。
 */
export const LINE_TEAM_POINTS = 100;
export const LINE_TRIGGER_BONUS = 50;

/** N 人一队的棋盘宽度。少于 3 人时按 3 人宽度开局（11 列）。 */
export const MIN_BOARD_TEAM_SIZE = 3;
export function boardWidthFor(teamSize: number): number {
  const n = Math.max(MIN_BOARD_TEAM_SIZE, teamSize);
  return n * LANE_WIDTH + Math.max(0, n - 1) * LANE_GAP;
}

/** 某条车道第一格的列号。 */
export function laneStart(slot: number): number {
  return slot * (LANE_WIDTH + LANE_GAP);
}
