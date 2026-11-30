/**
 * 5v5 堆城堡 · 共享协议类型
 *
 * 核心规则（详见 docs/设计文档.md）：
 * - A/B 两队各 5 人，共享一块 23×26 的棋盘；
 * - 棋盘上叠着一张固定的城堡蓝图（296 格，无地面），两队各建一座；
 * - 砖块从 5 个固定吊塔位置落下，只能左移 / 右移 / 旋转 / 直落；
 * - 砖块不再消行：落在蓝图内就是城堡，落在蓝图外就是废料，永久留在棋盘上；
 * - 2:30 内先堆满 100% 城堡的队伍立即获胜；时间到按完整度决胜，
 *   完整度相同看废料更少；仍相同进入 30 秒加时，先补上一块城堡砖者胜。
 */

export type TeamId = 0 | 1;

export type GamePhase = "lobby" | "countdown" | "playing" | "result";

/** 5 种简化砖块；全部能放进 3×3。 */
export type BrickKey = "single" | "corner" | "bar" | "square" | "diagonal";

export type Dir = -1 | 0 | 1;

export type Cell = { x: number; y: number };

export type PlayerState = {
  id: string;
  name: string;
  color: string;
  /** 在 ROSTER 里的下标，棋盘格子的值 = colorIndex + 1。 */
  colorIndex: number;
  team: TeamId;
  /** 队内第几个（0 开始），决定颜色和出生吊塔。 */
  slot: number;
  /** 落在城堡蓝图内、且是自己填上的格数（首席建筑师）。 */
  correctCells: number;
  /** 落在蓝图外、变成废料的格数。 */
  wasteCells: number;
  /** 落定的砖块数。 */
  bricks: number;
  /** 整块都落在蓝图内的砖块数（完美砖匠）。 */
  perfectBricks: number;
  /** 落在屋顶/金色塔尖区域的格数（塔尖大师）。 */
  roofCells: number;
  /** 成功左移/右移/旋转次数（快手大师）。 */
  operations: number;
  connected: boolean;
  /** 出生吊塔被堵死，本局不再出新砖块。 */
  blocked: boolean;
  /** 下一块，手柄和大屏都会显示。 */
  nextKey: BrickKey;
};

export type ActivePieceState = {
  playerId: string;
  team: TeamId;
  colorIndex: number;
  /** 绝对棋盘坐标。 */
  cells: Cell[];
  /** 直落预览（ghost）：按当前横向位置一直落到底会占的格子。 */
  ghost: Cell[];
};

export type TeamState = {
  id: TeamId;
  name: string;
  color: string;
  /** 当前队伍人数（大厅里是已入座人数；比赛中是固定的 N）。 */
  size: number;
  players: PlayerState[];
  /** 已填上的蓝图格数。 */
  correctCells: number;
  /** 蓝图外废料格数。 */
  wasteCells: number;
  /** 本局城堡目标总格数。 */
  targetCells: number;
  /** 完整度，0～100，保留 1 位小数。 */
  coverage: number;
  /** 是否已经 100% 堆满。 */
  complete: boolean;
  /** 仅大屏快照带棋盘；手机手柄快照省略，减少 4G 流量。 */
  board?: number[];
  /** 仅大屏快照带正在下落的砖块和直落预览。 */
  active?: ActivePieceState[];
};

export type LastEvent = {
  id: number;
  team: TeamId;
  playerId?: string;
  playerName?: string;
  color?: string;
  kind: "perfect" | "milestone" | "complete" | "blocked";
  text: string;
  /** 服务端 tick，用于大屏判断飘字是否还该显示。 */
  at: number;
};

export type MatchResult = {
  winner: TeamId | null;
  reason: "castle" | "time" | "overtime" | "draw" | "sealed";
  coverage: [number, number];
  correctCells: [number, number];
  wasteCells: [number, number];
  /** 本局贡献最多城堡砖的玩家。 */
  mvp?: {
    playerId: string;
    name: string;
    team: TeamId;
    color: string;
    correctCells: number;
    perfectBricks: number;
  };
};

export type GameSnapshot = {
  phase: GamePhase;
  roomId: string;
  tick: number;
  /** 倒计时剩余秒数，仅在 countdown 阶段有意义。 */
  countdown: number;
  /** 本局每队人数 N。 */
  teamSize: number;
  boardWidth: number;
  boardHeight: number;
  minTeamSize: number;
  maxTeamSize: number;
  /** 本局剩余时间（毫秒）；加时阶段是加时剩余时间。 */
  timeLeftMs: number;
  overtime: boolean;
  teams: [TeamState, TeamState];
  message: string;
  detail: string;
  result: MatchResult | null;
  events: LastEvent[];
  elapsedMs: number;
  /** 大厅/结算页用：两队人数相同且都在 min/max 内、且没人掉线时，主持人可以开始。 */
  canStart: boolean;
};

export type WsClientMessage =
  | { type: "join"; role: "display" | "player"; token?: string }
  | { type: "input"; dir: Dir }
  | { type: "rotate" }
  | { type: "drop" }
  | { type: "start" }
  | { type: "reset" }
  | { type: "clear-seats" }
  | { type: "ping" };

export type WsServerMessage =
  | { type: "welcome"; playerId?: string; token?: string; joinUrl: string }
  | { type: "snapshot"; snapshot: GameSnapshot }
  | { type: "error"; message: string }
  | { type: "pong" };

/**
 * 颜色名单：A/B 两队共用同一套。
 * 第 N 个进队的人拿第 N 个颜色，所以 A 队和 B 队都可能有「小红」。
 * 队伍本身没有颜色，只有 A队 / B队 两个名字；手柄靠队伍名 pill + 玩家色区别人。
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

export const MIN_TEAM_SIZE = 5;
export const MAX_TEAM_SIZE = 5;
export const TICK_RATE = 60;
export const TICK_MS = 1000 / TICK_RATE;
export const COUNTDOWN_SECONDS = 3;
export const MATCH_TIME_MS = 150_000;
export const OVERTIME_MS = 30_000;
/** 比赛阶段大屏广播频率；选手手柄只需要低频状态。 */
export const DISPLAY_SNAPSHOT_EVERY_TICKS = 2;
export const PLAYER_SNAPSHOT_EVERY_TICKS = 6;
