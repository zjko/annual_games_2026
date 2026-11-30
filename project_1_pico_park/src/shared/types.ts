/**
 * lobby     大厅，等人扫码
 * countdown 开局倒计时
 * intro     新关卡的开场白（画面定格，让大家看清地形）
 * playing   游戏中
 * cleared   本关结束（通过、超时或被跳过），稍后进入下一关
 * victory   六关全部结束，显示最终排名
 */
export type GamePhase = "lobby" | "countdown" | "intro" | "playing" | "cleared" | "victory";

/** 一关是怎么结束的：完成挑战、时间用完、还是被主持人跳过。只有完成挑战才有过关奖励。 */
export type LevelEnd = "cleared" | "timeout" | "skipped";

export type PlayerInput = {
  left: boolean;
  right: boolean;
  jump: boolean;
};

export type Vec2 = { x: number; y: number };

export type Rect = { x: number; y: number; w: number; h: number };

export type PlayerState = {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
  facing: 1 | -1;
  slot: number;
  /** 本局个人累计得分（计分规则见 src/shared/score.ts）。 */
  score: number;
};

export type SwitchState = {
  id: string;
  pressed: boolean;
  rect: Rect;
  /**
   * plate（默认）：台面上的踏板，脚底中心落在矩形内算踩住。
   * button：悬在高处的按钮，站稳的角色身体碰到矩形算按住——矩形放在「踩着一个队友」
   * 才够得着的高度，所以需要两个人叠起来并且都留在原地。
   */
  kind?: "plate" | "button";
  /** 现在是谁踩着它（多人同时踩时算先到的那位）。机关生效时由这个角色得分。 */
  heldBy?: string;
  /** 这个机关本关已经给过分了：每个机关每关只算一次，来回踩刷不了分。 */
  scored?: boolean;
};

export type DoorState = {
  id: string;
  open: boolean;
  rect: Rect;
  /** 控制这扇门的踏板：全部在同一帧被踩住，门才打开。 */
  switchIds: string[];
  /** latch：打开后不会再关。hold：必须一直踩着，松开就关。 */
  mode: "latch" | "hold";
  /** 只用于 hold 门：这块踏板被踩一下，门就永久打开。 */
  lockSwitchId?: string;
  locked?: boolean;
};

/**
 * 旗杆终点的成绩。旗杆关不看「全员到达」，而是比高度：
 * 过了旗杆并且站稳的人里，站得最高的那位在第几层，旗子就升到第几层。
 * 旗子升到最高层算完成挑战；时间到还没升到顶，就按已有的高度结算。
 */
export type FlagState = {
  layers: number;
  /** 旗子现在的高度值多少分（在场的每个人都已经拿到这么多）。 */
  score: number;
};

export type GoalState = {
  /** 终点区。旗杆关里旗杆立在它的左沿，整个矩形都算「过了旗杆」。 */
  rect: Rect;
  /** 到达过终点区的角色 id（旗杆关不用）。 */
  reachedBy: string[];
  /** 有这一项时是旗杆关。 */
  flag?: FlagState;
};

export type LevelState = {
  id: string;
  name: string;
  platforms: Rect[];
  switches: SwitchState[];
  doors: DoorState[];
  goal: GoalState;
  spawnPoints: Vec2[];
  /** 本关剩余时间（帧）。归零时本关结束，没有过关奖励。 */
  ticksLeft: number;
};

/** 排行榜的一行。名次从 1 开始，同分并列（两个第 1 名之后是第 3 名）。 */
export type RankEntry = {
  id: string;
  name: string;
  color: string;
  slot: number;
  score: number;
  rank: number;
};

export type GameSnapshot = {
  phase: GamePhase;
  roomId: string;
  tick: number;
  countdown: number;
  minPlayers: number;
  maxPlayers: number;
  players: PlayerState[];
  level: LevelState;
  /** 当前是第几关（从 0 开始）和总关数。 */
  levelIndex: number;
  levelCount: number;
  /**
   * 个人得分排行榜，按名次排好。游戏中随得分实时变化；
   * 全部结束后定格，之后有人断线也不会从榜上消失。
   */
  ranking: RankEntry[];
  /** 本局累计的游戏时间（只算 playing 阶段）。 */
  elapsedMs: number;
  message: string;
  /** message 的补充说明，目前用来写本关结算（「全员 +100 分…」）。没有时是空字符串。 */
  detail: string;
  /** cleared / victory 阶段：刚结束的这一关是怎么结束的。其他阶段是 null。 */
  levelEnd: LevelEnd | null;
  victoryAt: number | null;
};

export type WsClientMessage =
  | { type: "join"; role: "display" | "player"; token?: string }
  | { type: "input"; input: PlayerInput }
  | { type: "start" }
  | { type: "reset" }
  | { type: "skip" }
  | { type: "ping" };

export type WsServerMessage =
  | { type: "welcome"; playerId?: string; token?: string; joinUrl: string }
  | { type: "snapshot"; snapshot: GameSnapshot }
  | { type: "error"; message: string }
  | { type: "pong" };

/** 按座位顺序分配的角色：名字与颜色一一对应，玩家无需输入昵称。 */
export const PLAYER_ROSTER = [
  { name: "小红", color: "#FF5A5F" },
  { name: "小蓝", color: "#3D9BFF" },
  { name: "小黄", color: "#FFD23F" },
  { name: "小绿", color: "#4CD97B" },
  { name: "小白", color: "#F4F4F8" },
  { name: "小黑", color: "#2F3142" },
] as const;

/** 踏板编号：画面上的标记、门上的指示灯和文字提示都用同一套编号。 */
export const SWITCH_LABELS = ["①", "②", "③", "④"] as const;

/**
 * 旗杆得分表：下标是「摸到旗杆时站在第几层」（1 = 站在地上，5 = 五人叠罗汉的最上面）。
 * 沿用马里奥旗杆的档位。旗子每升高一档，在场的每个人都拿到两档之间的差额。
 */
export const FLAG_SCORES = [0, 100, 400, 800, 2000, 5000] as const;

/** 角色碰撞盒尺寸。 */
export const PLAYER_W = 40;
export const PLAYER_H = 48;

/** 关卡世界尺寸（逻辑像素）。服务端用它做边界，大屏用它做缩放。 */
export const WORLD_W = 960;
export const WORLD_H = 600;

export const TICK_RATE = 60;
export const PHYSICS_DT = 1 / TICK_RATE;
