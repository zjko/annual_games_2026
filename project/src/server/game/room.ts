import { randomUUID } from "node:crypto";
import { LEVELS } from "../../shared/levels.js";
import { rankPlayers } from "../../shared/score.js";
import type {
  GamePhase,
  GameSnapshot,
  LevelEnd,
  LevelState,
  PlayerInput,
  PlayerState,
  RankEntry,
} from "../../shared/types.js";
import { PLAYER_ROSTER, TICK_RATE } from "../../shared/types.js";
import { stepPlayers } from "./physics.js";
import { awardClear, isLevelCleared, isTimeUp, solidTerrain, updateLevel } from "./rules.js";
import type { WebSocket } from "ws";

const DEFAULT_MIN = 5;
const MAX_PLAYERS = 5;
const COUNTDOWN_SECONDS = 3;
/** 过关后停留多久再切到下一关。 */
const CLEARED_MS = 1500;
/** 新关卡亮相后定格多久再开始（让大家先看清地形）。 */
const INTRO_MS = 2500;
const VICTORY_HOLD_MS = 500;

type ClientRef = {
  ws: WebSocket;
  role: "display" | "player";
  playerId?: string;
};

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)} 分 ${String(total % 60).padStart(2, "0")} 秒`;
}

function formatClock(ticks: number): string {
  const total = Math.floor(ticks / TICK_RATE);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export class GameRoom {
  readonly roomId: string;
  private phase: GamePhase = "lobby";
  private tick = 0;
  /** 本局累计的游戏帧数，只在 playing 阶段增加。 */
  private playTicks = 0;
  private countdown = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  /** 过关 → 开场白 → 开始 之间的定时器。 */
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  private players = new Map<string, PlayerState>();
  private inputs = new Map<string, PlayerInput>();
  private tokens = new Map<string, string>();
  private clients = new Set<ClientRef>();
  private levelIndex = 0;
  private level: LevelState = LEVELS[0].create();
  private message: string;
  /** message 的补充说明：本关结算时写「全员 +100 分…」。 */
  private detail = "";
  /** 刚结束的这一关是怎么结束的；开始下一关（或新的一局）时清空。 */
  private levelEnd: LevelEnd | null = null;
  /** 全部结束时定格的排行榜；之后有人断线也不会从榜上消失。 */
  private finalRanking: RankEntry[] | null = null;
  private victoryAt: number | null = null;
  private readonly minPlayers: number;

  constructor(roomId: string, minPlayers?: number) {
    this.roomId = roomId;
    this.minPlayers = minPlayers ?? Number(process.env.MIN_PLAYERS ?? DEFAULT_MIN);
    this.message = `扫码加入，凑齐 ${this.minPlayers} 人即可开始！`;
  }

  getJoinPath(token: string): string {
    return `/controller/?room=${encodeURIComponent(this.roomId)}&token=${encodeURIComponent(token)}`;
  }

  attachClient(ws: WebSocket, role: "display" | "player", playerId?: string): void {
    this.clients.add({ ws, role, playerId });
    ws.on("close", () => {
      this.clients.forEach((c) => {
        if (c.ws === ws) this.clients.delete(c);
      });
      if (role === "player" && playerId) {
        this.players.delete(playerId);
        this.inputs.delete(playerId);
        this.tokens.forEach((pid, tok) => {
          if (pid === playerId) this.tokens.delete(tok);
        });
        if (this.phase === "lobby") {
          if (this.players.size < this.minPlayers) {
            this.message = `扫码加入，还需 ${this.minPlayers - this.players.size} 人（${this.players.size}/${MAX_PLAYERS}）`;
          }
        } else if (this.phase !== "victory") {
          // 排名公布之后榜单已经定格，离开的人还在榜上，结算文字不用改
          this.message = "有玩家离开，等待重新集结…";
        }
      }
      this.broadcast();
    });
    this.broadcast();
  }

  issuePlayerToken(playerId: string): string {
    const token = randomUUID().replace(/-/g, "").slice(0, 12);
    this.tokens.set(token, playerId);
    return token;
  }

  joinPlayer(): { playerId: string; token: string; slot: number } | null {
    if (this.players.size >= MAX_PLAYERS) return null;
    if (this.phase !== "lobby" && this.phase !== "victory") return null;

    // 取最小的空座位：有人中途离开后，新玩家补上空出来的角色，名字和颜色不会重复
    const taken = new Set([...this.players.values()].map((p) => p.slot));
    let slot = 0;
    while (taken.has(slot)) slot++;

    const id = randomUUID();
    const spawn = this.level.spawnPoints[slot] ?? this.level.spawnPoints[0];
    const { name: safeName, color } = PLAYER_ROSTER[slot % PLAYER_ROSTER.length];

    const player: PlayerState = {
      id,
      name: safeName,
      color,
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      grounded: false,
      facing: 1,
      slot,
      score: 0,
    };
    this.players.set(id, player);
    this.inputs.set(id, { left: false, right: false, jump: false });
    const token = this.issuePlayerToken(id);
    this.message =
      this.players.size >= this.minPlayers
        ? `已满员！大屏将自动倒计时…（${this.players.size}/${MAX_PLAYERS}）`
        : `欢迎 ${safeName}！还需 ${this.minPlayers - this.players.size} 人（${this.players.size}/${MAX_PLAYERS}）`;

    if (this.players.size >= this.minPlayers && this.phase === "lobby") {
      this.startCountdown();
    }

    return { playerId: id, token, slot };
  }

  resolveToken(token: string): string | null {
    return this.tokens.get(token) ?? null;
  }

  setInput(playerId: string, input: PlayerInput): void {
    if (!this.players.has(playerId)) return;
    let left = !!input.left;
    let right = !!input.right;
    if (left && right) right = false;
    this.inputs.set(playerId, { left, right, jump: !!input.jump });
  }

  requestStart(): void {
    if (this.players.size < this.minPlayers) {
      this.message = `还需 ${this.minPlayers - this.players.size} 人才能开始`;
      this.broadcast();
      return;
    }
    if (this.phase === "lobby" || this.phase === "victory") {
      this.startCountdown();
    }
  }

  /** 回到大厅，从第一关重新开始（玩家保留座位）。 */
  reset(): void {
    this.stopLoops();
    this.phase = "lobby";
    this.tick = 0;
    this.playTicks = 0;
    this.victoryAt = null;
    this.resetScores();
    this.loadLevel(0);
    this.message = "已重置，凑齐人数后从第一关再次出发！";
    this.broadcast();
  }

  /**
   * 主持人跳过当前关卡：队伍卡住、或者中途有人离开导致人数不够时用。
   * 最终关上跳过等于「就按现在的成绩结算」。
   */
  skipLevel(): void {
    if (this.phase !== "playing") return;
    this.finishLevel("skipped");
  }

  /** 新的一局：所有人的得分清零，上一局的排行榜作废。 */
  private resetScores(): void {
    for (const p of this.players.values()) p.score = 0;
    this.finalRanking = null;
    this.detail = "";
    this.levelEnd = null;
  }

  private startCountdown(): void {
    if (this.countdownTimer) return;
    this.stopLoops();
    this.phase = "countdown";
    this.countdown = COUNTDOWN_SECONDS;
    this.tick = 0;
    this.playTicks = 0;
    this.victoryAt = null;
    this.resetScores();
    // 倒计时期间就亮出第一关，玩家可以先看清地形
    this.loadLevel(0);
    this.message = "准备出发！";
    this.broadcast();
    this.countdownTimer = setInterval(() => {
      this.countdown -= 1;
      if (this.countdown <= 0) {
        this.stopCountdown();
        this.beginPlay();
      }
      this.broadcast();
    }, 1000);
  }

  private stopCountdown(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  /** 换关：重建关卡数据，所有人回到新关卡的出生点。 */
  private loadLevel(index: number): void {
    this.levelIndex = index;
    this.level = LEVELS[index].create();
    for (const p of this.players.values()) {
      const spawn = this.level.spawnPoints[p.slot] ?? this.level.spawnPoints[0];
      p.x = spawn.x;
      p.y = spawn.y;
      p.vx = 0;
      p.vy = 0;
      p.grounded = false;
    }
  }

  private beginPlay(): void {
    this.phase = "playing";
    this.detail = "";
    this.message = this.objectiveMessage();
    if (!this.loopTimer) {
      this.loopTimer = setInterval(() => this.simulateTick(), 1000 / TICK_RATE);
    }
    this.broadcast();
  }

  private stopLoops(): void {
    this.stopCountdown();
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
  }

  private simulateTick(): void {
    if (this.phase !== "playing") return;
    this.tick++;
    this.playTicks++;

    const players = [...this.players.values()];
    stepPlayers(
      players,
      this.inputs,
      solidTerrain(this.level),
      (p) => this.level.spawnPoints[p.slot] ?? this.level.spawnPoints[0]
    );
    updateLevel(this.level, players);
    this.message = this.objectiveMessage();

    // 先看是否完成：压着最后一帧完成的也算完成
    if (isLevelCleared(this.level, players)) {
      this.finishLevel("cleared");
      return;
    }
    if (isTimeUp(this.level)) {
      this.finishLevel("timeout");
      return;
    }
    this.broadcast();
  }

  /** 本关结束：结算得分，不是最后一关就过场到下一关，否则公布排名。 */
  private finishLevel(end: LevelEnd): void {
    const number = this.levelIndex + 1;
    const name = this.level.name;
    const players = [...this.players.values()];
    const isLast = this.levelIndex >= LEVELS.length - 1;
    this.levelEnd = end;

    if (end === "cleared") {
      const bonus = awardClear(this.level, players);
      this.message = `第 ${number} 关「${name}」通过！`;
      this.detail = `全员 +${bonus.clear} 分 · 剩余 ${formatClock(this.level.ticksLeft)}，时间奖励 +${bonus.time} 分`;
    } else {
      this.message = end === "timeout" ? `时间到！第 ${number} 关「${name}」未完成` : `已跳过第 ${number} 关「${name}」`;
      // 最终关没到顶不算白玩：旗子升到哪一档，那一档的分已经加给每个人了
      this.detail = isLast ? "按旗子现在的高度结算，没有过关奖励" : "本关没有过关奖励";
    }

    if (isLast) {
      this.phase = "victory";
      this.victoryAt = Date.now();
      this.finalRanking = rankPlayers(players);
      const best = this.finalRanking.filter((r) => r.rank === 1);
      this.message =
        best.length > 0
          ? `闯关结束！第 1 名：${best.map((r) => r.name).join("、")}（${best[0].score} 分），用时 ${formatTime(this.elapsedMs())}`
          : "闯关结束！";
      this.stopLoops();
      this.broadcast();
      setTimeout(() => this.broadcast(), VICTORY_HOLD_MS);
      return;
    }

    this.phase = "cleared";
    this.broadcast();

    this.phaseTimer = setTimeout(() => {
      this.loadLevel(this.levelIndex + 1);
      this.phase = "intro";
      this.detail = "";
      this.levelEnd = null;
      this.message = `第 ${this.levelIndex + 1} 关「${this.level.name}」——${LEVELS[this.levelIndex].tips[0]}`;
      this.broadcast();
      this.phaseTimer = setTimeout(() => {
        this.phaseTimer = null;
        this.beginPlay();
      }, INTRO_MS);
    }, CLEARED_MS);
  }

  private elapsedMs(): number {
    return Math.round((this.playTicks / TICK_RATE) * 1000);
  }

  /** 大屏底部的一句话提示。人数不够这一关的最低要求时，提示主持人跳过。 */
  private objectiveMessage(): string {
    const def = LEVELS[this.levelIndex];
    if (this.players.size < def.minPlayers) {
      return `这一关至少需要 ${def.minPlayers} 人，现在只有 ${this.players.size} 人——主持人可以点「跳过本关」`;
    }
    return def.objective(this.level, this.players.size);
  }

  snapshot(): GameSnapshot {
    const { goal } = this.level;
    return {
      phase: this.phase,
      roomId: this.roomId,
      tick: this.tick,
      countdown: this.countdown,
      minPlayers: this.minPlayers,
      maxPlayers: MAX_PLAYERS,
      players: [...this.players.values()].sort((a, b) => a.slot - b.slot),
      level: {
        ...this.level,
        switches: this.level.switches.map((s) => ({ ...s })),
        doors: this.level.doors.map((d) => ({ ...d })),
        goal: { ...goal, reachedBy: [...goal.reachedBy], flag: goal.flag && { ...goal.flag } },
      },
      levelIndex: this.levelIndex,
      levelCount: LEVELS.length,
      ranking: this.finalRanking ?? rankPlayers([...this.players.values()]),
      elapsedMs: this.elapsedMs(),
      message: this.message,
      detail: this.detail,
      levelEnd: this.levelEnd,
      victoryAt: this.victoryAt,
    };
  }

  broadcast(): void {
    const snap = this.snapshot();
    const data = JSON.stringify({ type: "snapshot", snapshot: snap });
    for (const client of this.clients) {
      if (client.ws.readyState === 1) {
        client.ws.send(data);
      }
    }
  }
}
