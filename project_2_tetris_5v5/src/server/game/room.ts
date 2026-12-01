import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { WebSocket } from "ws";
import {
  boardWidthFor,
  BOARD_HEIGHT,
  COUNTDOWN_SECONDS,
  LANE_WIDTH,
  MATCH_TIME_MS,
  MAX_TEAM_SIZE,
  MIN_TEAM_SIZE,
  ROSTER,
  TEAMS,
  type Dir,
  type GamePhase,
  type GameSnapshot,
  type PlayerState,
  type TeamId,
  type TeamState,
} from "../../shared/types.js";
import { pickTeamNames } from "../../shared/team-names.js";
import { createGrid } from "./board.js";
import { TetrisMatch } from "./match.js";

type ClientRef = {
  ws: WebSocket;
  role: "display" | "player";
  playerId?: string;
};

const DEFAULT_MIN_TEAM = 5;
const DEFAULT_MAX_TEAM = 10;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * 一个房间 = 一场 5v5～10v10 比赛。
 *
 * 流程：lobby（扫码入座）→ countdown 3 秒 → playing 5:00 → result。
 * 大厅/结算页的主持人按钮都由大屏页面发消息触发，和 Pico Park 一样没有额外鉴权，
 * 现场请只在主持人电脑上打开 /display/。
 */
export class GameRoom {
  readonly roomId: string;
  /** 羊年主题队名，每次房间创建/换一批时随机抽两个、随机分到 A/B。 */
  private teamNames: [string, string];
  private readonly botsEnabled: boolean;
  private readonly softDropEnabled: boolean;
  private readonly minTeamSize: number;
  private readonly maxTeamSize: number;

  private phase: GamePhase = "lobby";
  private countdown = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private tickCounter = 0;
  private lastTickAt = 0;

  private match: TetrisMatch | null = null;
  private players: [PlayerState[], PlayerState[]] = [[], []];
  private closedSeats: [Set<number>, Set<number>] = [new Set(), new Set()];
  private tokens = new Map<string, string>();
  private clients = new Set<ClientRef>();

  private message: string;
  private detail = "";

  constructor(roomId: string) {
    this.roomId = roomId;
    this.teamNames = pickTeamNames();
    this.botsEnabled =
      process.env.ENABLE_BOTS === "true" || process.env.ENABLE_BOTS === "1";
    this.softDropEnabled =
      process.env.ENABLE_SOFT_DROP === "true" ||
      process.env.ENABLE_SOFT_DROP === "1";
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

  private teamIndex(playerId: string): TeamId | null {
    if (this.players[0].some((p) => p.id === playerId)) return 0;
    if (this.players[1].some((p) => p.id === playerId)) return 1;
    return null;
  }

  /** 扫码入座。随机进入 A/B 两队，但保证人数差不超过 1；只在大厅允许。 */
  joinPlayer(): { playerId: string; token: string; slot: number } | null {
    if (this.phase !== "lobby") return null;
    const [a, b] = this.players;
    if (a.length >= this.maxTeamSize && b.length >= this.maxTeamSize) return null;

    // 随机分组：人少的一队优先；人数相同时真正随机。
    let team: TeamId;
    if (a.length < b.length) team = 0;
    else if (b.length < a.length) team = 1;
    else team = Math.random() < 0.5 ? 0 : 1;
    if (this.players[team].length >= this.maxTeamSize) team = team === 0 ? 1 : 0;
    if (this.players[team].length >= this.maxTeamSize) return null;

    const taken = new Set([
      ...this.players[team].map((p) => p.slot),
      ...this.closedSeats[team],
    ]);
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
      score: 0,
      lines: 0,
      triggeredLines: 0,
      cellsPlaced: 0,
      assistLines: 0,
      operations: 0,
      ready: false,
      connected: true,
      nextKey: "O",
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
          this.message = "有玩家回到比赛，继续加油！";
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
      this.message = "有玩家掉线，队伍继续比赛；回到手柄页可以重连";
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

  setSoftDrop(playerId: string, active: boolean): void {
    if (!this.softDropEnabled) return;
    if (this.phase !== "playing" || !this.match) return;
    this.match.setSoftDrop(playerId, active);
  }

  /** 手柄上报的 WS 往返延迟，仅真人；大屏玩家条实时显示。 */
  setLatency(playerId: string, ms: number): void {
    if (!Number.isFinite(ms)) return;
    const clamped = Math.max(0, Math.min(9999, Math.round(ms)));
    const player = [...this.players[0], ...this.players[1]].find(
      (item) => item.id === playerId
    );
    if (!player || player.isBot) return;
    player.latencyMs = clamped;
  }

  rotate(playerId: string): void {
    if (this.phase !== "playing" || !this.match) return;
    this.match.rotate(playerId);
  }

  /** 玩家在加入页设置昵称并点准备。昵称可选，最多 4 个字；准备后不可再改。 */
  setReady(playerId: string, name?: string): void {
    if (this.phase !== "lobby") return;
    const player = this.findPlayer(playerId);
    if (!player || player.ready) return;
    if (typeof name === "string") {
      const cleaned = Array.from(name.trim()).slice(0, 4).join("");
      if (cleaned) player.name = cleaned;
    }
    player.ready = true;
    this.message = this.lobbyMessage();
    this.broadcast(true, true);
  }

  /** display 上手动加一个测试/演示机器人；自动 ready，进人少的一队。 */
  addBot(): boolean {
    if (!this.botsEnabled || this.phase !== "lobby") return false;
    const [a, b] = this.players;
    let team: TeamId;
    if (a.length < b.length) team = 0;
    else if (b.length < a.length) team = 1;
    else team = Math.random() < 0.5 ? 0 : 1;
    if (this.players[team].length >= this.maxTeamSize) team = team === 0 ? 1 : 0;
    if (this.players[team].length >= this.maxTeamSize) return false;

    const taken = new Set([
      ...this.players[team].map((p) => p.slot),
      ...this.closedSeats[team],
    ]);
    let slot = 0;
    while (taken.has(slot) && slot < this.maxTeamSize) slot++;
    if (slot >= this.maxTeamSize) return false;

    const roster = ROSTER[slot % ROSTER.length];
    const botCount = [...this.players[0], ...this.players[1]].filter(
      (p) => p.isBot
    ).length;
    const player: PlayerState = {
      id: randomUUID(),
      name: `AI·${botCount + 1}`,
      color: roster.color,
      colorIndex: slot % ROSTER.length,
      team,
      slot,
      score: 0,
      lines: 0,
      triggeredLines: 0,
      cellsPlaced: 0,
      assistLines: 0,
      operations: 0,
      ready: true,
      isBot: true,
      connected: true,
      nextKey: "O",
    };
    this.players[team].push(player);
    this.message = this.lobbyMessage();
    this.broadcast(true, true);
    return true;
  }

  /** 准备阶段的座位管理：调整玩家队伍/位置，颜色跟着 slot 走。 */
  movePlayer(playerId: string, team: TeamId, slot: number): void {
    if (this.phase !== "lobby") return;
    if (team !== 0 && team !== 1) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.maxTeamSize) return;
    if (this.closedSeats[team].has(slot)) return;
    const fromTeam = this.teamIndex(playerId);
    if (fromTeam === null) return;
    const player = this.players[fromTeam].find((p) => p.id === playerId);
    if (!player) return;
    if (player.team === team && player.slot === slot) return;

    const target = this.players[team].find((p) => p.slot === slot);
    const oldTeam = player.team;
    const oldSlot = player.slot;
    this.players[fromTeam] = this.players[fromTeam].filter((p) => p.id !== playerId);

    if (target && target.id !== playerId) {
      this.players[team] = this.players[team].filter((p) => p.id !== target.id);
      target.team = oldTeam;
      target.slot = oldSlot;
      this.assignColor(target);
      target.ready = target.isBot === true;
      this.players[oldTeam].push(target);
    }

    player.team = team;
    player.slot = slot;
    this.assignColor(player);
    player.ready = player.isBot === true;
    this.players[team].push(player);
    this.message = this.lobbyMessage();
    this.broadcast(true, true);
  }

  /** 准备阶段踢人：释放座位/token，通知手柄并断开连接。 */
  kickPlayer(playerId: string): void {
    if (this.phase !== "lobby") return;
    const team = this.teamIndex(playerId);
    if (team === null) return;
    const player = this.players[team].find((p) => p.id === playerId);
    if (!player) return;
    this.players[team] = this.players[team].filter((p) => p.id !== playerId);
    for (const [token, pid] of [...this.tokens]) {
      if (pid === playerId) this.tokens.delete(token);
    }
    for (const client of [...this.clients]) {
      if (client.role === "player" && client.playerId === playerId) {
        try {
          client.ws.send(
            JSON.stringify({ type: "kicked", message: "你已被主持人移出房间" })
          );
        } catch {
          /* ignore */
        }
        try {
          client.ws.close();
        } catch {
          /* ignore */
        }
        this.clients.delete(client);
      }
    }
    this.message = `${this.teamNames[team]} ${player.name} 已被移出`;
    this.broadcast(true, true);
  }

  /** 准备阶段关闭/打开一个空座位。 */
  setSeatClosed(team: TeamId, slot: number, closed: boolean): void {
    if (this.phase !== "lobby") return;
    if (team !== 0 && team !== 1) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.maxTeamSize) return;
    if (this.players[team].some((p) => p.slot === slot)) return;
    if (closed) this.closedSeats[team].add(slot);
    else this.closedSeats[team].delete(slot);
    this.message = this.lobbyMessage();
    this.broadcast(true, true);
  }

  private assignColor(player: PlayerState): void {
    const roster = ROSTER[player.slot % ROSTER.length];
    player.color = roster.color;
    player.colorIndex = player.slot % ROSTER.length;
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
    const notReady = [...a, ...b].filter((p) => !p.ready).length;
    if (notReady > 0) {
      this.message = `还有 ${notReady} 名玩家未准备`;
      this.broadcast(true, true);
      return;
    }
    this.startCountdown();
  }

  private startCountdown(): void {
    this.stopLoops();
    this.match = new TetrisMatch(this.players[0], this.players[1], {
      teamNames: this.teamNames,
    });
    for (const team of this.players) {
      for (const p of team) {
        p.score = 0;
        p.lines = 0;
        p.nextKey = "O";
      }
    }
    this.phase = "countdown";
    this.countdown = COUNTDOWN_SECONDS;
    this.detail = "";
    this.message = "准备开始！";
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
    this.message = "比赛开始！任意一整行填满就消行；一个人卡住，全队立即输";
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
    const red = a.length;
    const blue = b.length;
    const redScore = this.match?.snapshot().teams[0].score ?? 0;
    const blueScore = this.match?.snapshot().teams[1].score ?? 0;
    this.detail = `${this.teamNames[0]} ${redScore} : ${blueScore} ${this.teamNames[1]} · ${red}v${blue}`;

    if (!result) {
      this.message = "比赛结束";
    } else if (result.winner === null) {
      this.message = "5:00 时间到，双方平局";
    } else {
      const winnerName = this.teamNames[result.winner];
      if (result.reason === "topout") {
        const loser = result.loserPlayerId ? this.findPlayer(result.loserPlayerId) : null;
        this.message = loser
          ? `${this.teamNames[loser.team]} ${loser.name} 卡住，${winnerName} 获胜！`
          : `${winnerName} 获胜！`;
      } else {
        this.message = `${winnerName} 时间到获胜！`;
      }
    }
    this.broadcast(true, true);
  }

  /** 回到大厅，保留座位，分数清零（协议保留；大屏主要用「换一批」）。 */
  reset(): void {
    this.stopLoops();
    this.match = null;
    this.phase = "lobby";
    this.countdown = 0;
    this.detail = "";
    for (const team of this.players) {
      for (const p of team) {
        p.score = 0;
        p.lines = 0;
        p.triggeredLines = 0;
        p.cellsPlaced = 0;
        p.assistLines = 0;
        p.operations = 0;
        p.ready = p.isBot === true;
        p.nextKey = "O";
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
    this.teamNames = pickTeamNames();
    this.players = [[], []];
    this.closedSeats = [new Set(), new Set()];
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
    const total = a + b;
    const ready = [...this.players[0], ...this.players[1]].filter((p) => p.ready).length;
    if (a === 0 && b === 0) {
      return `扫码加入：每队 ${this.minTeamSize}～${this.maxTeamSize} 人，玩家准备后主持人开始`;
    }
    if (a === b) {
      if (a < this.minTeamSize) return `${this.teamNames[0]} ${a} · ${this.teamNames[1]} ${b}，每队至少 ${this.minTeamSize} 人`;
      if (ready < total) {
        return `${this.teamNames[0]} ${a} · ${this.teamNames[1]} ${b}，还有 ${total - ready} 人未准备`;
      }
      return `${this.teamNames[0]} ${a} · ${this.teamNames[1]} ${b}，全部准备，可以开始！`;
    }
    return `${this.teamNames[0]} ${a} · ${this.teamNames[1]} ${b}，还差 ${Math.abs(a - b)} 人`;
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
    return [...a, ...b].every((p) => p.connected && p.ready);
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
    base.botsEnabled = this.botsEnabled;
    base.softDropEnabled = this.softDropEnabled;
    base.botCount = [...this.players[0], ...this.players[1]].filter(
      (p) => p.isBot
    ).length;
    return base;
  }

  private lobbySnapshot(full: boolean): GameSnapshot {
    const n = this.currentTeamSize();
    const width = boardWidthFor(n);
    const empty = full ? Array.from(createGrid(width, BOARD_HEIGHT)) : undefined;
    const teamState = (team: PlayerState[], id: TeamId): TeamState => ({
      id,
      name: this.teamNames[id],
      color: TEAMS[id].color,
      score: 0,
      size: team.length,
      players: team
        .map((p) => ({ ...p }))
        .sort((a, b) => a.slot - b.slot),
      closedSlots: [...this.closedSeats[id]],
      ...(full ? { board: empty!.slice(), active: [] } : {}),
    });
    return {
      phase: "lobby",
      roomId: this.roomId,
      tick: 0,
      countdown: 0,
      teamSize: n,
      laneWidth: LANE_WIDTH,
      boardWidth: width,
      boardHeight: BOARD_HEIGHT,
      minTeamSize: this.minTeamSize,
      maxTeamSize: this.maxTeamSize,
      timeLeftMs: MATCH_TIME_MS,
      teams: [teamState(this.players[0], 0), teamState(this.players[1], 1)],
      message: this.message,
      detail: this.detail,
      result: null,
      lastClear: null,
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
