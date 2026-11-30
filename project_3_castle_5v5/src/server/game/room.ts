import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { WebSocket } from "ws";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  CASTLE_TARGET_CELLS,
} from "../../shared/castle.js";
import {
  COUNTDOWN_SECONDS,
  MATCH_TIME_MS,
  MAX_TEAM_SIZE,
  ROSTER,
  TEAMS,
  type Dir,
  type GamePhase,
  type GameSnapshot,
  type PlayerState,
  type TeamId,
  type TeamState,
} from "../../shared/types.js";
import { createGrid } from "./board.js";
import { CastleMatch } from "./match.js";

type ClientRef = {
  ws: WebSocket;
  role: "display" | "player";
  playerId?: string;
};

const DEFAULT_MIN_TEAM = 5;
const DEFAULT_MAX_TEAM = 5;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * 一个房间 = 一场 5v5 堆城堡。
 *
 * 流程：lobby（扫码入座）→ countdown 3 秒 → playing 2:30 → result。
 * 大厅/结算页的主持人按钮都由大屏页面发消息触发，和 Pico Park / 俄罗斯方块一样
 * 没有额外鉴权，现场请只在主持人电脑上打开 /display/。
 */
export class GameRoom {
  readonly roomId: string;
  private readonly minTeamSize: number;
  private readonly maxTeamSize: number;

  private phase: GamePhase = "lobby";
  private countdown = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private tickCounter = 0;
  private lastTickAt = 0;
  private overtimeAnnounced = false;

  private match: CastleMatch | null = null;
  private players: [PlayerState[], PlayerState[]] = [[], []];
  private tokens = new Map<string, string>();
  private clients = new Set<ClientRef>();

  private message: string;
  private detail = "";

  constructor(roomId: string) {
    this.roomId = roomId;
    this.minTeamSize = clamp(
      Number(process.env.MIN_TEAM_SIZE ?? DEFAULT_MIN_TEAM) || DEFAULT_MIN_TEAM,
      1,
      MAX_TEAM_SIZE
    );
    this.maxTeamSize = clamp(
      Number(process.env.MAX_TEAM_SIZE ?? DEFAULT_MAX_TEAM) || DEFAULT_MAX_TEAM,
      this.minTeamSize,
      MAX_TEAM_SIZE
    );
    this.message = this.lobbyMessage();
  }

  joinPath(): string {
    return `/controller/?room=${encodeURIComponent(this.roomId)}`;
  }

  issueToken(playerId: string): string {
    const token = randomUUID().replace(/-/g, "").slice(0, 12);
    this.tokens.set(token, playerId);
    return token;
  }

  resolveToken(token: string): string | null {
    return this.tokens.get(token) ?? null;
  }

  findPlayer(playerId: string): PlayerState | null {
    for (const team of this.players) {
      const found = team.find((p) => p.id === playerId);
      if (found) return found;
    }
    return null;
  }

  /** 扫码入座。随机进入 A/B 两队，但保证人数差不超过 1；只在大厅允许。 */
  joinPlayer(): { playerId: string; token: string; slot: number } | null {
    if (this.phase !== "lobby") return null;
    const [a, b] = this.players;
    if (a.length >= this.maxTeamSize && b.length >= this.maxTeamSize) return null;

    let team: TeamId;
    if (a.length < b.length) team = 0;
    else if (b.length < a.length) team = 1;
    else team = Math.random() < 0.5 ? 0 : 1;
    if (this.players[team].length >= this.maxTeamSize) team = team === 0 ? 1 : 0;
    if (this.players[team].length >= this.maxTeamSize) return null;

    const taken = new Set(this.players[team].map((p) => p.slot));
    let slot = 0;
    while (taken.has(slot) && slot < this.maxTeamSize) slot++;
    if (slot >= this.maxTeamSize) return null;

    const roster = ROSTER[slot % ROSTER.length];
    const player: PlayerState = {
      id: randomUUID(),
      name: roster.name,
      color: roster.color,
      colorIndex: slot % ROSTER.length,
      team,
      slot,
      correctCells: 0,
      wasteCells: 0,
      bricks: 0,
      perfectBricks: 0,
      roofCells: 0,
      operations: 0,
      connected: true,
      blocked: false,
      nextKey: "single",
    };
    this.players[team].push(player);
    const token = this.issueToken(player.id);
    this.message = this.lobbyMessage();
    this.broadcast(true, true);
    return { playerId: player.id, token, slot };
  }

  attachClient(ws: WebSocket, role: "display" | "player", playerId?: string): void {
    const client: ClientRef = { ws, role, playerId };
    this.clients.add(client);

    if (role === "player" && playerId) {
      const player = this.findPlayer(playerId);
      if (player) {
        player.connected = true;
        if (this.match && this.phase === "playing") {
          this.match.setConnected(playerId, true);
          this.message = "有玩家回到比赛，继续砌城堡！";
        }
      }
    }

    ws.on("close", () => {
      this.clients.delete(client);
      if (role === "player" && playerId) this.handlePlayerLeave(playerId);
    });

    this.broadcast(true, true);
  }

  private handlePlayerLeave(playerId: string): void {
    const player = this.findPlayer(playerId);
    if (!player) return;

    if (this.phase === "lobby") {
      this.removePlayer(playerId);
      this.message = this.lobbyMessage();
    } else if (this.phase === "countdown") {
      // 倒计时只有 3 秒；这时离开就把倒计时取消，避免开局少人。
      this.stopCountdown();
      this.match = null;
      this.removePlayer(playerId);
      this.phase = "lobby";
      this.message = "有玩家离开，倒计时取消，请主持人重新开始";
    } else if (this.phase === "playing") {
      player.connected = false;
      this.match?.setConnected(playerId, false);
      this.message = "有玩家掉线，队伍继续建造；回到手柄页可以重连";
    } else {
      player.connected = false;
      this.match?.setConnected(playerId, false);
    }
    this.broadcast(true, true);
  }

  private removePlayer(playerId: string): void {
    for (const team of this.players) {
      const i = team.findIndex((p) => p.id === playerId);
      if (i >= 0) team.splice(i, 1);
    }
    for (const [token, id] of this.tokens) {
      if (id === playerId) this.tokens.delete(token);
    }
  }

  setInput(playerId: string, dir: Dir): void {
    if (this.phase !== "playing" || !this.match) return;
    if (dir !== -1 && dir !== 0 && dir !== 1) return;
    this.match.setDir(playerId, dir);
  }

  rotate(playerId: string): void {
    if (this.phase !== "playing" || !this.match) return;
    this.match.rotate(playerId);
  }

  drop(playerId: string): void {
    if (this.phase !== "playing" || !this.match) return;
    this.match.hardDrop(playerId);
  }

  /** 主持人点开始 / 再来一局。 */
  requestStart(): void {
    if (this.phase !== "lobby" && this.phase !== "result") {
      this.message = "比赛正在进行中";
      this.broadcast(true, true);
      return;
    }
    const [a, b] = this.players;
    if (a.length !== b.length) {
      this.message = "两队人数必须相同才能开始";
      this.broadcast(true, true);
      return;
    }
    if (a.length < this.minTeamSize || a.length > this.maxTeamSize) {
      this.message = `每队需要 ${this.minTeamSize}～${this.maxTeamSize} 人（现在 ${a.length} 人）`;
      this.broadcast(true, true);
      return;
    }
    if ([...a, ...b].some((p) => !p.connected)) {
      this.message = "有玩家掉线，请等他们回来，或点「换一批」";
      this.broadcast(true, true);
      return;
    }
    this.startCountdown();
  }

  private startCountdown(): void {
    this.stopLoops();
    this.overtimeAnnounced = false;
    this.match = new CastleMatch(this.players[0], this.players[1]);
    for (const team of this.players) {
      for (const p of team) {
        p.correctCells = 0;
        p.wasteCells = 0;
        p.bricks = 0;
        p.perfectBricks = 0;
        p.roofCells = 0;
        p.operations = 0;
        p.blocked = false;
        p.nextKey = "single";
      }
    }
    this.phase = "countdown";
    this.countdown = COUNTDOWN_SECONDS;
    this.detail = "";
    this.message = "准备开始！先堆满城堡的队伍获胜";
    this.broadcast(true, true);

    this.countdownTimer = setInterval(() => {
      this.countdown -= 1;
      if (this.countdown <= 0) {
        this.stopCountdown();
        this.beginPlaying();
        return;
      }
      this.message = `${this.countdown} 秒后开始`;
      this.broadcast(true, true);
    }, 1000);
  }

  private beginPlaying(): void {
    if (!this.match) return;
    this.match.begin();
    if (this.match.finished) {
      this.finishMatch();
      return;
    }
    this.phase = "playing";
    this.tickCounter = 0;
    this.lastTickAt = performance.now();
    this.message = "开始建造！看大屏瞄准，按「落下」直接放置；落在蓝图外会变成废料";
    this.startTickLoop();
    this.broadcast(true, true);
  }

  private startTickLoop(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.onTick(), 1000 / 60);
  }

  private onTick(): void {
    if (!this.match || this.phase !== "playing") return;
    const now = performance.now();
    const dt = now - this.lastTickAt;
    this.lastTickAt = now;
    this.match.tick(dt);
    this.tickCounter += 1;

    if (this.match.isOvertime && !this.overtimeAnnounced) {
      this.overtimeAnnounced = true;
      this.message = "双方打平！加时 30 秒：先补上一块城堡砖的队伍获胜";
      this.broadcast(true, true);
    }

    if (this.match.finished) {
      this.finishMatch();
      return;
    }
    if (this.tickCounter % 2 === 0) this.broadcast(true, false);
    if (this.tickCounter % 6 === 0) this.broadcast(false, true);
  }

  private finishMatch(): void {
    const result = this.match?.matchResult ?? null;
    this.phase = "result";
    this.stopLoops();
    const [a, b] = this.players;
    const snap = this.match?.snapshot() ?? null;
    const covA = snap?.teams[0].coverage ?? 0;
    const covB = snap?.teams[1].coverage ?? 0;
    this.detail = `${TEAMS[0].name} ${covA}% · ${snap?.teams[0].correctCells ?? 0}/${CASTLE_TARGET_CELLS} 格 · 废料 ${snap?.teams[0].wasteCells ?? 0} ｜ ${TEAMS[1].name} ${covB}% · ${snap?.teams[1].correctCells ?? 0}/${CASTLE_TARGET_CELLS} 格 · 废料 ${snap?.teams[1].wasteCells ?? 0}`;

    if (!result) {
      this.message = "比赛结束";
    } else if (result.winner === null) {
      this.message = "双方完整度和废料完全相同，平局";
    } else {
      const winnerName = TEAMS[result.winner].name;
      if (result.reason === "castle") {
        this.message = `${winnerName} 率先堆满 100% 城堡，封顶获胜！`;
      } else if (result.reason === "overtime") {
        this.message = `${winnerName} 加时赛率先补上一块城堡砖，获胜！`;
      } else if (result.reason === "sealed") {
        this.message = `双方吊塔都被堵住，${winnerName} 完整度更高，获胜！`;
      } else {
        this.message = `${winnerName} 时间到获胜：完整度更高`;
      }
    }
    this.broadcast(true, true);
  }

  /** 回到大厅，保留座位。 */
  reset(): void {
    this.stopLoops();
    this.match = null;
    this.phase = "lobby";
    this.countdown = 0;
    this.detail = "";
    this.overtimeAnnounced = false;
    for (const team of this.players) {
      for (const p of team) {
        p.correctCells = 0;
        p.wasteCells = 0;
        p.bricks = 0;
        p.perfectBricks = 0;
        p.roofCells = 0;
        p.operations = 0;
        p.blocked = false;
        p.nextKey = "single";
      }
    }
    this.message = this.lobbyMessage();
    this.broadcast(true, true);
  }

  /** 换一批：清空座位，让下一组扫码。 */
  clearSeats(): void {
    this.stopLoops();
    this.match = null;
    this.phase = "lobby";
    this.countdown = 0;
    this.detail = "";
    this.overtimeAnnounced = false;
    this.players = [[], []];
    this.tokens.clear();
    this.message = this.lobbyMessage();
    this.broadcast(true, true);
  }

  private stopCountdown(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private stopLoops(): void {
    this.stopCountdown();
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private lobbyMessage(): string {
    const a = this.players[0].length;
    const b = this.players[1].length;
    if (a === 0 && b === 0) {
      return `扫码加入：每队 ${this.minTeamSize}～${this.maxTeamSize} 人，两队人数相同后主持人开始`;
    }
    if (a === b) {
      if (a < this.minTeamSize) return `${TEAMS[0].name} ${a} · ${TEAMS[1].name} ${b}，每队至少 ${this.minTeamSize} 人`;
      return `${TEAMS[0].name} ${a} · ${TEAMS[1].name} ${b}，人齐了，可以开始！`;
    }
    return `${TEAMS[0].name} ${a} · ${TEAMS[1].name} ${b}，还差 ${Math.abs(a - b)} 人`;
  }

  private currentTeamSize(): number {
    if (this.match) return this.match.teamSize;
    return Math.min(
      this.maxTeamSize,
      Math.max(this.minTeamSize, this.players[0].length, this.players[1].length)
    );
  }

  private canStart(): boolean {
    if (this.phase !== "lobby" && this.phase !== "result") return false;
    const [a, b] = this.players;
    if (a.length !== b.length) return false;
    if (a.length < this.minTeamSize || a.length > this.maxTeamSize) return false;
    return [...a, ...b].every((p) => p.connected);
  }

  snapshot(): GameSnapshot {
    return this.buildSnapshot(true);
  }

  playerSnapshot(): GameSnapshot {
    return this.buildSnapshot(false);
  }

  private buildSnapshot(full: boolean): GameSnapshot {
    const base = this.match
      ? full
        ? this.match.snapshot()
        : this.match.lightSnapshot()
      : this.lobbySnapshot(full);

    base.phase = this.phase;
    base.roomId = this.roomId;
    base.countdown = this.countdown;
    base.message = this.message;
    base.detail = this.detail;
    base.minTeamSize = this.minTeamSize;
    base.maxTeamSize = this.maxTeamSize;
    base.canStart = this.canStart();
    return base;
  }

  private lobbySnapshot(full: boolean): GameSnapshot {
    const empty = full ? Array.from(createGrid(BOARD_WIDTH, BOARD_HEIGHT)) : undefined;
    const teamState = (team: PlayerState[], id: TeamId): TeamState => ({
      id,
      name: TEAMS[id].name,
      color: TEAMS[id].color,
      size: team.length,
      players: team.map((p) => ({ ...p })).sort((a, b) => a.slot - b.slot),
      correctCells: 0,
      wasteCells: 0,
      targetCells: CASTLE_TARGET_CELLS,
      coverage: 0,
      complete: false,
      ...(full ? { board: empty!.slice(), active: [] } : {}),
    });
    return {
      phase: "lobby",
      roomId: this.roomId,
      tick: 0,
      countdown: 0,
      teamSize: this.currentTeamSize(),
      boardWidth: BOARD_WIDTH,
      boardHeight: BOARD_HEIGHT,
      minTeamSize: this.minTeamSize,
      maxTeamSize: this.maxTeamSize,
      timeLeftMs: MATCH_TIME_MS,
      overtime: false,
      teams: [teamState(this.players[0], 0), teamState(this.players[1], 1)],
      message: this.message,
      detail: this.detail,
      result: null,
      events: [],
      elapsedMs: 0,
      canStart: this.canStart(),
    };
  }

  broadcast(full = true, light = true): void {
    const displayData =
      full && [...this.clients].some((c) => c.role === "display")
        ? JSON.stringify({ type: "snapshot", snapshot: this.snapshot() })
        : null;
    const playerData =
      light && [...this.clients].some((c) => c.role === "player")
        ? JSON.stringify({ type: "snapshot", snapshot: this.playerSnapshot() })
        : null;

    for (const client of this.clients) {
      if (client.ws.readyState !== 1) continue;
      const data = client.role === "display" ? displayData : playerData;
      if (data) client.ws.send(data);
    }
  }
}
