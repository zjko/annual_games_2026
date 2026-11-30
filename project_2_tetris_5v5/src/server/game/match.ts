import {
  boardWidthFor,
  BOARD_HEIGHT,
  LANE_WIDTH,
  LINE_TEAM_POINTS,
  LINE_TRIGGER_BONUS,
  MATCH_TIME_MS,
  TEAMS,
  type ActivePieceState,
  type Dir,
  type GameSnapshot,
  type LastClear,
  type MatchResult,
  type PieceKey,
  type PlayerState,
  type TeamId,
  type TeamState,
} from "../../shared/types.js";
import {
  KICKS,
  pieceCells,
  shuffleBag,
  spawnX,
  SPAWN_Y,
} from "../../shared/tetromino.js";
import {
  addOccupied,
  clearRows,
  collidesGrid,
  collidesOccupied,
  createGrid,
  fullRows,
  lockCells,
  type Grid,
} from "./board.js";
import {
  BotAi,
  DEFAULT_BOT_STRATEGY,
  getStrategy,
  type BotStrategyId,
  type BotWeights,
} from "./ai/index.js";
import type { Piece, PendingSpawn, TeamBoard } from "./types.js";

const LOCK_DELAY_MS = 300;
const MAX_LOCK_RESETS = 15;
const SPAWN_WAIT_MS = 3000;
const MOVE_DELAY_MS = 160;
const MOVE_REPEAT_MS = 55;
const MAX_STEP_MS = 100;

/**
 * 消行计分：
 * - 本队每个成员 +100 × 行数；
 * - 触发消除的玩家再 +50 × 行数；
 * - 返回本队总分增量（全员基础分 + 触发奖励）。
 */
export function applyLineClearScore(
  players: readonly PlayerState[],
  trigger: PlayerState,
  rows: number
): number {
  const base = rows * LINE_TEAM_POINTS;
  const bonus = rows * LINE_TRIGGER_BONUS;
  for (const player of players) player.score += base;
  trigger.score += bonus;
  return base * players.length + bonus;
}

type InputState = { dir: Dir; repeatMs: number };

export type MatchOptions = {
  laneWidth?: number;
  height?: number;
  rng?: () => number;
  /** 房间随机抽到的两队羊年队名；不传则用默认 A队/B队。 */
  teamNames?: [string, string];
  /** 测试/演示：覆盖 AI 评分权重，用于自动化调参。 */
  botWeights?: Partial<BotWeights>;
  /** 测试/演示：覆盖机器人策略；默认读 BOT_STRATEGY / structural。 */
  botStrategy?: BotStrategyId;
};

/**
 * 一局服务端权威对局：两块棋盘、两队各 N 个同时下落的方块。
 * 房间负责大厅/倒计时/开下一局；这里只负责从 begin() 到 result 的比赛本身。
 */
export class TetrisMatch {
  readonly teamSize: number;
  readonly laneWidth: number;
  readonly height: number;
  readonly width: number;

  readonly teams: [TeamBoard, TeamBoard];

  private readonly playerById = new Map<string, PlayerState>();
  private readonly teamOf = new Map<string, TeamBoard>();
  private readonly bags = new Map<string, PieceKey[]>();
  private readonly inputs = new Map<string, InputState>();
  private readonly pendingRotations = new Set<string>();
  private readonly botAi: BotAi;
  private readonly rng: () => number;

  private playing = false;
  private tickCount = 0;
  private elapsedMs = 0;
  private timeLeftMs = MATCH_TIME_MS;
  private result: MatchResult | null = null;
  private lastClear: LastClear | null = null;

  constructor(team0: PlayerState[], team1: PlayerState[], options: MatchOptions = {}) {
    this.teamSize = Math.min(team0.length, team1.length);
    this.laneWidth = options.laneWidth ?? LANE_WIDTH;
    this.height = options.height ?? BOARD_HEIGHT;
    this.width = boardWidthFor(this.teamSize);
    this.rng = options.rng ?? Math.random;
    const strategyId =
      options.botStrategy ??
      process.env.BOT_STRATEGY ??
      DEFAULT_BOT_STRATEGY;
    this.botAi = new BotAi(
      {
        width: this.width,
        height: this.height,
        otherOccupied: (team, exclude) =>
          this.otherOccupied(team, exclude),
        tryRotate: (team, piece) => this.tryRotate(team, piece),
        tryMove: (team, piece, dx, dy) =>
          this.tryMove(team, piece, dx, dy),
        resetLock: (piece) => this.resetLock(piece),
      },
      getStrategy(strategyId),
      options.botWeights
    );
    const teamNames = options.teamNames ?? [TEAMS[0].name, TEAMS[1].name];

    this.teams = [
      this.makeTeam(0, team0, teamNames[0], TEAMS[0].color),
      this.makeTeam(1, team1, teamNames[1], TEAMS[1].color),
    ];
    for (const team of this.teams) {
      for (const player of team.players) {
        this.playerById.set(player.id, player);
        this.teamOf.set(player.id, team);
      }
    }
  }

  private makeTeam(id: TeamId, players: PlayerState[], name: string, color: string): TeamBoard {
    return {
      id,
      name,
      color,
      size: this.teamSize,
      players: players.slice(0, this.teamSize),
      grid: createGrid(this.width, this.height),
      pieces: new Map(),
      pending: new Map(),
      score: 0,
    };
  }

  get finished(): boolean {
    return this.result !== null;
  }

  get matchResult(): MatchResult | null {
    return this.result;
  }

  /** 倒计时结束时调用：清空棋盘、给每个在线玩家发第一块。 */
  begin(): void {
    this.playing = true;
    this.tickCount = 0;
    this.elapsedMs = 0;
    this.timeLeftMs = MATCH_TIME_MS;
    this.botAi.reset();
    this.result = null;
    this.lastClear = null;

    for (const team of this.teams) {
      team.grid = createGrid(this.width, this.height);
      team.pieces.clear();
      team.pending.clear();
      team.score = 0;
    }
    this.inputs.clear();
    this.pendingRotations.clear();

    for (const team of this.teams) {
      for (const player of team.players) {
        player.score = 0;
        player.lines = 0;
        player.triggeredLines = 0;
        player.cellsPlaced = 0;
        player.assistLines = 0;
        player.operations = 0;
        this.bags.set(player.id, shuffleBag(this.rng));
        player.nextKey = this.drawFromBag(player.id);
        this.inputs.set(player.id, { dir: 0, repeatMs: 0 });
        if (player.connected) this.spawnFor(team, player);
        if (this.result) return;
      }
    }
  }

  setDir(playerId: string, dir: Dir): void {
    const input = this.inputs.get(playerId);
    const team = this.teamOf.get(playerId);
    const player = this.playerById.get(playerId);
    if (!input || !team || !player) return;
    if (input.dir === dir) return;
    input.dir = dir;
    if (dir === 0) return;
    const piece = team.pieces.get(playerId);
    if (piece && this.tryMove(team, piece, dir, 0)) this.resetLock(piece);
    input.repeatMs = MOVE_DELAY_MS;
  }

  /** 加速下落只对真人生效：点一下只向下走一格；机器人没有输入，不受影响。 */
  setSoftDrop(playerId: string, active: boolean): void {
    if (!active) return;
    const player = this.playerById.get(playerId);
    const team = this.teamOf.get(playerId);
    if (!player || !team || player.isBot) return;
    const piece = team.pieces.get(playerId);
    if (!piece) return;
    if (this.tryMove(team, piece, 0, 1)) this.resetLock(piece);
  }

  /** 旋转是点按事件；同一 tick 内多次点按只会转一次。 */
  rotate(playerId: string): void {
    if (this.playerById.has(playerId)) this.pendingRotations.add(playerId);
  }

  /** 连接/断开时由房间调用；掉线时移除正在下落的块，不锁进棋盘。 */
  setConnected(playerId: string, connected: boolean): void {
    const player = this.playerById.get(playerId);
    const team = this.teamOf.get(playerId);
    if (!player || !team) return;
    player.connected = connected;
    if (!connected) {
      team.pieces.delete(playerId);
      team.pending.delete(playerId);
      const input = this.inputs.get(playerId);
      if (input) input.dir = 0;
      return;
    }
    if (this.playing && !this.result) this.spawnFor(team, player);
  }

  tick(dtMs: number): void {
    if (!this.playing || this.result) return;
    const dt = Math.max(0, Math.min(dtMs, MAX_STEP_MS));
    this.tickCount += 1;
    this.elapsedMs += dt;

    this.timeLeftMs -= dt;
    if (this.timeLeftMs <= 0) {
      this.timeLeftMs = 0;
      this.finishByTime();
      return;
    }

    for (const team of this.teams) {
      for (const [playerId, pending] of [...team.pending]) {
        if (this.elapsedMs - pending.since > SPAWN_WAIT_MS) {
          const player = this.playerById.get(playerId);
          if (player) this.finishTopout(player);
          return;
        }
        this.trySpawnPending(team, playerId);
        if (this.result) return;
      }

      this.botAi.tick(team, this.elapsedMs);
      for (const player of team.players) {
        if (player.isBot && player.connected) {
          this.botAi.execute(team, player, this.elapsedMs);
          if (this.result) return;
        }
      }

      const pieces = [...team.pieces.values()].sort(
        (a, b) => b.y - a.y || a.playerId.localeCompare(b.playerId)
      );
      for (const piece of pieces) {
        const player = this.playerById.get(piece.playerId);
        const input = this.inputs.get(piece.playerId);
        if (!player || !input) continue;

        if (this.pendingRotations.delete(piece.playerId)) {
          if (this.tryRotate(team, piece)) this.resetLock(piece);
        }

        if (input.dir !== 0) {
          input.repeatMs -= dt;
          if (input.repeatMs <= 0) {
            if (this.tryMove(team, piece, input.dir, 0)) this.resetLock(piece);
            input.repeatMs = MOVE_REPEAT_MS;
          }
        }

        piece.fallMs += dt;
        const interval = this.fallInterval();
        if (piece.fallMs >= interval) {
          piece.fallMs -= interval;
          if (this.tryMove(team, piece, 0, 1)) {
            piece.lockMs = 0;
            piece.lockResets = 0;
            continue;
          }
        }

        // 只有踩在静态方块 / 地板上才开始锁定倒计时；
        // 踩在别人正在下的块上不算落地，等对方让开。
        const below = pieceCells(
          piece.key,
          piece.rotation,
          piece.x,
          piece.y + 1
        );
        const grounded = collidesGrid(team.grid, this.width, this.height, below);
        if (!grounded) {
          piece.lockMs = 0;
          continue;
        }
        piece.lockMs += dt;
        if (piece.lockMs >= LOCK_DELAY_MS) {
          this.lockPiece(team, piece, player);
          if (this.result) return;
        }
      }
    }
  }

  snapshot(): GameSnapshot {
    return this.buildSnapshot(true);
  }

  /** 手机端只拿分数/状态，不带棋盘。 */
  lightSnapshot(): GameSnapshot {
    return this.buildSnapshot(false);
  }

  private buildSnapshot(full: boolean): GameSnapshot {
    const teams = this.teams.map((team) => this.teamSnapshot(team, full)) as [
      TeamState,
      TeamState,
    ];
    return {
      phase: this.result ? "result" : "playing",
      roomId: "",
      tick: this.tickCount,
      countdown: 0,
      teamSize: this.teamSize,
      laneWidth: this.laneWidth,
      boardWidth: this.width,
      boardHeight: this.height,
      minTeamSize: 5,
      maxTeamSize: 10,
      timeLeftMs: Math.max(0, this.timeLeftMs),
      teams,
      message: "",
      detail: "",
      result: this.result,
      lastClear: this.lastClear,
      elapsedMs: Math.round(this.elapsedMs),
      canStart: false,
    };
  }

  private teamSnapshot(team: TeamBoard, full: boolean): TeamState {
    const active: ActivePieceState[] = full
      ? [...team.pieces.values()].map((piece) => {
          const player = this.playerById.get(piece.playerId)!;
          return {
            playerId: piece.playerId,
            team: team.id,
            colorIndex: player.colorIndex,
            cells: pieceCells(piece.key, piece.rotation, piece.x, piece.y),
          };
        })
      : [];
    return {
      id: team.id,
      name: team.name,
      color: team.color,
      score: team.score,
      size: this.teamSize,
      players: team.players
        .map((p) => ({ ...p }))
        .sort((a, b) => a.slot - b.slot),
      ...(full ? { board: Array.from(team.grid), active } : {}),
    };
  }

  private fallInterval(): number {
    return Math.max(200, 800 - Math.floor(this.elapsedMs / 30_000) * 120);
  }

  private otherOccupied(team: TeamBoard, exclude: string): Set<number> {
    const occupied = new Set<number>();
    for (const [playerId, piece] of team.pieces) {
      if (playerId === exclude) continue;
      addOccupied(
        occupied,
        this.width,
        pieceCells(piece.key, piece.rotation, piece.x, piece.y)
      );
    }
    return occupied;
  }

  private tryMove(team: TeamBoard, piece: Piece, dx: number, dy: number): boolean {
    const cells = pieceCells(
      piece.key,
      piece.rotation,
      piece.x + dx,
      piece.y + dy
    );
    if (collidesGrid(team.grid, this.width, this.height, cells)) return false;
    const occupied = this.otherOccupied(team, piece.playerId);
    if (collidesOccupied(team.grid, this.width, this.height, cells, occupied)) {
      return false;
    }
    piece.x += dx;
    piece.y += dy;
    return true;
  }

  private tryRotate(team: TeamBoard, piece: Piece): boolean {
    const rotation = (piece.rotation + 1) & 3;
    const occupied = this.otherOccupied(team, piece.playerId);
    for (const [dx, dy] of KICKS) {
      const cells = pieceCells(piece.key, rotation, piece.x + dx, piece.y + dy);
      if (!collidesOccupied(team.grid, this.width, this.height, cells, occupied)) {
        piece.rotation = rotation;
        piece.x += dx;
        piece.y += dy;
        const player = this.playerById.get(piece.playerId);
        if (player) player.operations += 1;
        return true;
      }
    }
    return false;
  }

  private resetLock(piece: Piece): void {
    if (piece.lockMs <= 0) return;
    if (piece.lockResets >= MAX_LOCK_RESETS) return;
    piece.lockMs = 0;
    piece.lockResets += 1;
  }

  private lockPiece(team: TeamBoard, piece: Piece, player: PlayerState): void {
    const cells = pieceCells(piece.key, piece.rotation, piece.x, piece.y);
    lockCells(team.grid, this.width, cells, player.colorIndex + 1);
    player.cellsPlaced += cells.length;
    const rows = fullRows(team.grid, this.width, this.height);
    team.pieces.delete(piece.playerId);

    if (rows.length > 0) {
      // 消行前按颜色统计助攻：一行里除了触发者之外，还有哪些玩家的格子。
      const assistByRow = rows.map((row) => {
        const owners = new Set<string>();
        const start = row * this.width;
        for (let x = 0; x < this.width; x++) {
          const value = team.grid[start + x];
          if (value === 0) continue;
          const owner = team.players.find((p) => p.colorIndex === value - 1);
          if (owner) owners.add(owner.id);
        }
        return owners;
      });

      team.grid = clearRows(team.grid, this.width, this.height, rows);
      const base = rows.length * LINE_TEAM_POINTS;
      const bonus = rows.length * LINE_TRIGGER_BONUS;
      const gained = applyLineClearScore(team.players, player, rows.length);
      player.triggeredLines += rows.length;
      for (const owners of assistByRow) {
        for (const ownerId of owners) {
          if (ownerId === player.id) continue;
          const teammate = team.players.find((p) => p.id === ownerId);
          if (teammate) teammate.assistLines += 1;
        }
      }
      // 团队消行数对所有队员都增加，显示成「团队行数」；
      // 个人贡献通过触发奖励 +50/行 拉开，带动队内竞争。
      for (const teammate of team.players) teammate.lines += rows.length;
      team.score += gained;
      this.lastClear = {
        team: team.id,
        playerId: player.id,
        playerName: player.name,
        color: player.color,
        points: base,
        bonus,
        rows,
        at: this.tickCount,
      };
    }

    this.spawnFor(team, player);
  }

  private spawnFor(team: TeamBoard, player: PlayerState): void {
    if (this.result || !player.connected) return;
    if (team.pieces.has(player.id) || team.pending.has(player.id)) return;

    const key = player.nextKey;
    const x = spawnX(key, player.slot);
    const cells = pieceCells(key, 0, x, SPAWN_Y);

    if (collidesGrid(team.grid, this.width, this.height, cells)) {
      this.finishTopout(player);
      return;
    }
    const occupied = this.otherOccupied(team, player.id);
    if (collidesOccupied(team.grid, this.width, this.height, cells, occupied)) {
      team.pending.set(player.id, { since: this.elapsedMs });
      return;
    }

    team.pieces.set(player.id, {
      playerId: player.id,
      key,
      rotation: 0,
      x,
      y: SPAWN_Y,
      fallMs: 0,
      lockMs: 0,
      lockResets: 0,
    });
    player.nextKey = this.drawFromBag(player.id);
  }

  private trySpawnPending(team: TeamBoard, playerId: string): void {
    const player = this.playerById.get(playerId);
    const pending = team.pending.get(playerId);
    if (!player || !pending) return;
    if (!player.connected) {
      team.pending.delete(playerId);
      return;
    }
    const key = player.nextKey;
    const x = spawnX(key, player.slot);
    const cells = pieceCells(key, 0, x, SPAWN_Y);
    if (collidesGrid(team.grid, this.width, this.height, cells)) {
      this.finishTopout(player);
      return;
    }
    const occupied = this.otherOccupied(team, player.id);
    if (collidesOccupied(team.grid, this.width, this.height, cells, occupied)) return;

    team.pending.delete(playerId);
    team.pieces.set(playerId, {
      playerId,
      key,
      rotation: 0,
      x,
      y: SPAWN_Y,
      fallMs: 0,
      lockMs: 0,
      lockResets: 0,
    });
    player.nextKey = this.drawFromBag(playerId);
  }

  private drawFromBag(playerId: string): PieceKey {
    let bag = this.bags.get(playerId);
    if (!bag || bag.length === 0) {
      bag = shuffleBag(this.rng);
      this.bags.set(playerId, bag);
    }
    return bag.pop()!;
  }

  private finishTopout(player: PlayerState): void {
    if (this.result) return;
    this.result = {
      winner: player.team === 0 ? 1 : 0,
      reason: "topout",
      loserPlayerId: player.id,
    };
    this.finalize();
  }

  private finishByTime(): void {
    if (this.result) return;
    const [a, b] = this.teams;
    if (a.score === b.score) {
      this.finishDraw();
      return;
    }
    this.result = { winner: a.score > b.score ? 0 : 1, reason: "time" };
    this.finalize();
  }

  private finishDraw(): void {
    if (this.result) return;
    this.result = { winner: null, reason: "draw" };
    this.finalize();
  }

  private finalize(): void {
    this.playing = false;
    const all = [...this.playerById.values()];
    const best = all
      .slice()
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.team - b.team ||
          a.slot - b.slot ||
          a.name.localeCompare(b.name, "zh-CN")
      )
      .at(0);
    if (best) {
      this.result = {
        ...this.result!,
        mvp: {
          playerId: best.id,
          name: best.name,
          team: best.team,
          color: best.color,
          score: best.score,
          lines: best.lines,
        },
      };
    }
  }
}
