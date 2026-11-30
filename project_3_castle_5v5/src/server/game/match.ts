import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  CASTLE_MASK,
  CASTLE_TARGET_CELLS,
  REGION,
} from "../../shared/castle.js";
import {
  KICKS,
  brickCells,
  shuffleBag,
  spawnX,
  SPAWN_Y,
} from "../../shared/bricks.js";
import {
  MATCH_TIME_MS,
  MAX_TEAM_SIZE,
  OVERTIME_MS,
  TEAMS,
  type ActivePieceState,
  type BrickKey,
  type Dir,
  type GameSnapshot,
  type LastEvent,
  type MatchResult,
  type PlayerState,
  type TeamId,
  type TeamState,
} from "../../shared/types.js";
import {
  addOccupied,
  collidesGrid,
  collidesOccupied,
  createGrid,
  idx,
  lockCells,
  type Grid,
} from "./board.js";

const LOCK_DELAY_MS = 360;
const MAX_LOCK_RESETS = 20;
const SPAWN_DELAY_MS = 360;
const SPAWN_WAIT_MS = 4000;
const MOVE_DELAY_MS = 150;
const MOVE_REPEAT_MS = 50;
const MAX_STEP_MS = 100;
const FALL_START_MS = 520;
const FALL_MIN_MS = 180;
const FALL_ACCEL_EVERY_MS = 30_000;
const FALL_ACCEL_STEP_MS = 80;
const MAX_EVENTS = 12;

type Piece = {
  playerId: string;
  key: BrickKey;
  rotation: number;
  x: number;
  y: number;
  fallMs: number;
  lockMs: number;
  lockResets: number;
};

type PendingSpawn = {
  readyAt: number;
  /** 第一次尝试出生但被挡住的时间；0 = 还没被挡住过。 */
  blockedAt: number;
};

type TeamBoard = {
  id: TeamId;
  name: string;
  color: string;
  size: number;
  players: PlayerState[];
  grid: Grid;
  pieces: Map<string, Piece>;
  pending: Map<string, PendingSpawn>;
  correctCells: number;
  wasteCells: number;
  complete: boolean;
  lastMilestone: number;
};

type InputState = { dir: Dir; repeatMs: number };

export type MatchOptions = {
  rng?: () => number;
};

/**
 * 一局服务端权威对局：两块 23×26 棋盘，两队各 5 个吊塔同时下砖。
 *
 * 和俄罗斯方块最大的不同：没有消行。每一块落定后永久留在棋盘上，
 * 蓝图内的格子算城堡，蓝图外的格子算废料。因此「乱堆」会把自己队的
 * 出生吊塔堵死，而不是像消行游戏那样把垃圾清掉。
 */
export class CastleMatch {
  readonly teamSize: number;
  readonly width = BOARD_WIDTH;
  readonly height = BOARD_HEIGHT;

  readonly teams: [TeamBoard, TeamBoard];

  private readonly playerById = new Map<string, PlayerState>();
  private readonly teamOf = new Map<string, TeamBoard>();
  private readonly bags = new Map<string, BrickKey[]>();
  private readonly inputs = new Map<string, InputState>();
  private readonly pendingRotations = new Set<string>();
  private readonly rng: () => number;

  private playing = false;
  private tickCount = 0;
  private elapsedMs = 0;
  private timeLeftMs = MATCH_TIME_MS;
  private overtime = false;
  private overtimeLeftMs = 0;
  private result: MatchResult | null = null;
  private events: LastEvent[] = [];
  private eventSeq = 0;

  constructor(team0: PlayerState[], team1: PlayerState[], options: MatchOptions = {}) {
    this.teamSize = Math.max(1, Math.min(MAX_TEAM_SIZE, team0.length, team1.length));
    this.rng = options.rng ?? Math.random;

    this.teams = [
      this.makeTeam(0, team0, TEAMS[0].name, TEAMS[0].color),
      this.makeTeam(1, team1, TEAMS[1].name, TEAMS[1].color),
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
      correctCells: 0,
      wasteCells: 0,
      complete: false,
      lastMilestone: 0,
    };
  }

  get finished(): boolean {
    return this.result !== null;
  }

  get matchResult(): MatchResult | null {
    return this.result;
  }

  get isOvertime(): boolean {
    return this.overtime;
  }

  /** 倒计时结束时调用：清空棋盘、给每个在线玩家发第一块。 */
  begin(): void {
    this.playing = true;
    this.tickCount = 0;
    this.elapsedMs = 0;
    this.timeLeftMs = MATCH_TIME_MS;
    this.overtime = false;
    this.overtimeLeftMs = 0;
    this.result = null;
    this.events = [];
    this.eventSeq = 0;

    for (const team of this.teams) {
      team.grid = createGrid(this.width, this.height);
      team.pieces.clear();
      team.pending.clear();
      team.correctCells = 0;
      team.wasteCells = 0;
      team.complete = false;
      team.lastMilestone = 0;
    }
    this.inputs.clear();
    this.pendingRotations.clear();

    for (const team of this.teams) {
      for (const player of team.players) {
        resetPlayerStats(player);
        player.blocked = false;
        this.bags.set(player.id, shuffleBag(this.rng));
        player.nextKey = this.drawFromBag(player.id);
        this.inputs.set(player.id, { dir: 0, repeatMs: 0 });
        if (player.connected) this.scheduleSpawn(team, player.id, 0, true);
        if (this.result) return;
      }
    }
  }

  setDir(playerId: string, dir: Dir): void {
    const input = this.inputs.get(playerId);
    const team = this.teamOf.get(playerId);
    const player = this.playerById.get(playerId);
    if (!input || !team || !player || player.blocked) return;
    if (input.dir === dir) return;
    input.dir = dir;
    if (dir === 0) return;
    const piece = team.pieces.get(playerId);
    if (piece && this.tryMove(team, piece, dir, 0)) this.resetLock(piece);
    input.repeatMs = MOVE_DELAY_MS;
  }

  /** 旋转是点按事件；同一 tick 内多次点按只会转一次。 */
  rotate(playerId: string): void {
    if (this.playerById.has(playerId)) this.pendingRotations.add(playerId);
  }

  /** 直落：一直向下直到碰撞。只有落在静态棋盘/底行才立刻锁定；
   *  落在别人正在下的砖块上时先停住等待，避免锁出悬空格。 */
  hardDrop(playerId: string): void {
    if (!this.playing || this.result) return;
    const team = this.teamOf.get(playerId);
    const player = this.playerById.get(playerId);
    if (!team || !player || player.blocked) return;
    const piece = team.pieces.get(playerId);
    if (!piece) return;
    const distance = this.dropDistance(team, piece);
    piece.y += distance;

    const below = brickCells(piece.key, piece.rotation, piece.x, piece.y + 1);
    const grounded = collidesGrid(team.grid, this.width, this.height, below);
    if (grounded) {
      this.lockPiece(team, piece, player);
      return;
    }
    // 停在别的下落砖块上：不锁，等对方移开/落定后由 tick 继续处理。
    piece.fallMs = 0;
    piece.lockMs = 0;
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
    if (this.playing && !this.result && !player.blocked) {
      this.scheduleSpawn(team, playerId, 0);
    }
  }

  tick(dtMs: number): void {
    if (!this.playing || this.result) return;
    const dt = Math.max(0, Math.min(dtMs, MAX_STEP_MS));
    this.tickCount += 1;
    this.elapsedMs += dt;

    if (this.overtime) {
      this.overtimeLeftMs -= dt;
      if (this.overtimeLeftMs <= 0) {
        this.finishOvertimeTime();
        return;
      }
    } else {
      this.timeLeftMs -= dt;
      if (this.timeLeftMs <= 0) {
        this.timeLeftMs = 0;
        this.finishTimeOrOvertime();
        if (this.result) return;
      }
    }

    for (const team of this.teams) {
      for (const playerId of [...team.pending.keys()]) {
        this.trySpawnPending(team, playerId);
        if (this.result) return;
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

        // 只有踩在静态棋盘 / 地板上才开始锁定倒计时；
        // 踩在别人正在下的块上不算落地，等对方让开。
        const below = brickCells(piece.key, piece.rotation, piece.x, piece.y + 1);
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

    this.checkSealed();
  }

  snapshot(): GameSnapshot {
    return this.buildSnapshot(true);
  }

  /** 手机端只拿状态和统计，不带棋盘、下落块、飘字。 */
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
      boardWidth: this.width,
      boardHeight: this.height,
      minTeamSize: 5,
      maxTeamSize: 5,
      timeLeftMs: this.overtime ? Math.max(0, this.overtimeLeftMs) : Math.max(0, this.timeLeftMs),
      overtime: this.overtime,
      teams,
      message: "",
      detail: "",
      result: this.result,
      events: full ? this.events.slice(-MAX_EVENTS) : [],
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
            cells: brickCells(piece.key, piece.rotation, piece.x, piece.y),
            ghost: brickCells(
              piece.key,
              piece.rotation,
              piece.x,
              piece.y + this.dropDistance(team, piece)
            ),
          };
        })
      : [];
    return {
      id: team.id,
      name: team.name,
      color: team.color,
      size: this.teamSize,
      players: team.players.map((p) => ({ ...p })).sort((a, b) => a.slot - b.slot),
      correctCells: team.correctCells,
      wasteCells: team.wasteCells,
      targetCells: CASTLE_TARGET_CELLS,
      coverage: coveragePercent(team.correctCells),
      complete: team.complete,
      ...(full ? { board: Array.from(team.grid), active } : {}),
    };
  }

  private fallInterval(): number {
    const steps = Math.floor(this.elapsedMs / FALL_ACCEL_EVERY_MS);
    return Math.max(FALL_MIN_MS, FALL_START_MS - steps * FALL_ACCEL_STEP_MS);
  }

  private otherOccupied(team: TeamBoard, exclude: string): Set<number> {
    const occupied = new Set<number>();
    for (const [playerId, piece] of team.pieces) {
      if (playerId === exclude) continue;
      addOccupied(
        occupied,
        this.width,
        brickCells(piece.key, piece.rotation, piece.x, piece.y)
      );
    }
    return occupied;
  }

  private tryMove(team: TeamBoard, piece: Piece, dx: number, dy: number): boolean {
    const cells = brickCells(piece.key, piece.rotation, piece.x + dx, piece.y + dy);
    const occupied = this.otherOccupied(team, piece.playerId);
    if (collidesOccupied(team.grid, this.width, this.height, cells, occupied)) return false;
    piece.x += dx;
    piece.y += dy;
    if (dx !== 0) {
      const player = this.playerById.get(piece.playerId);
      if (player) player.operations += 1;
    }
    return true;
  }

  private tryRotate(team: TeamBoard, piece: Piece): boolean {
    const rotation = (piece.rotation + 1) & 3;
    const occupied = this.otherOccupied(team, piece.playerId);
    for (const [dx, dy] of KICKS) {
      const cells = brickCells(piece.key, rotation, piece.x + dx, piece.y + dy);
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

  private dropDistance(team: TeamBoard, piece: Piece): number {
    const occupied = this.otherOccupied(team, piece.playerId);
    let distance = 0;
    while (distance < this.height) {
      const cells = brickCells(piece.key, piece.rotation, piece.x, piece.y + distance + 1);
      if (collidesOccupied(team.grid, this.width, this.height, cells, occupied)) break;
      distance += 1;
    }
    return distance;
  }

  private lockPiece(team: TeamBoard, piece: Piece, player: PlayerState): void {
    const cells = brickCells(piece.key, piece.rotation, piece.x, piece.y);
    let target = 0;
    let waste = 0;
    let roof = 0;
    for (const cell of cells) {
      const region = CASTLE_MASK[idx(this.width, cell.x, cell.y)];
      if (region !== REGION.EMPTY) {
        target += 1;
        if (region === REGION.ROOF || region === REGION.GOLD) roof += 1;
      } else {
        waste += 1;
      }
    }

    lockCells(team.grid, this.width, cells, player.colorIndex + 1);
    player.bricks += 1;
    player.correctCells += target;
    player.wasteCells += waste;
    player.roofCells += roof;
    team.correctCells += target;
    team.wasteCells += waste;

    const perfect = waste === 0;
    if (perfect) {
      player.perfectBricks += 1;
      // 5 个人同时砌，完美砖块会非常多；连续完美只飘一条，避免把里程碑刷掉。
      if (this.events.at(-1)?.kind !== "perfect") {
        this.pushEvent({
          team: team.id,
          playerId: player.id,
          playerName: player.name,
          color: player.color,
          kind: "perfect",
          text: `${player.name} · 完美砖块`,
        });
      }
    }

    team.pieces.delete(piece.playerId);

    if (team.correctCells >= CASTLE_TARGET_CELLS) {
      team.complete = true;
      this.pushEvent({
        team: team.id,
        kind: "complete",
        text: `${team.name} · 城堡封顶！`,
      });
      this.finishCastle(team.id);
      return;
    }

    const milestone = Math.floor((team.correctCells / CASTLE_TARGET_CELLS) * 100 / 25) * 25;
    if (milestone > team.lastMilestone && milestone > 0) {
      team.lastMilestone = milestone;
      this.pushEvent({
        team: team.id,
        kind: "milestone",
        text: `${team.name} · 城堡完成 ${milestone}%`,
      });
    }

    if (this.overtime && target > 0) {
      this.finishOvertime(team.id);
      return;
    }

    this.scheduleSpawn(team, player.id, SPAWN_DELAY_MS);
  }

  private scheduleSpawn(
    team: TeamBoard,
    playerId: string,
    delayMs: number,
    attemptNow = false
  ): void {
    const player = this.playerById.get(playerId);
    if (!player || !player.connected || player.blocked) return;
    if (team.pieces.has(playerId) || team.pending.has(playerId)) return;
    team.pending.set(playerId, { readyAt: this.elapsedMs + delayMs, blockedAt: 0 });
    if (attemptNow && delayMs <= 0) this.trySpawnPending(team, playerId);
  }

  private trySpawnPending(team: TeamBoard, playerId: string): void {
    const player = this.playerById.get(playerId);
    const pending = team.pending.get(playerId);
    if (!player || !pending) return;
    if (!player.connected || player.blocked) {
      team.pending.delete(playerId);
      return;
    }
    if (this.elapsedMs < pending.readyAt) return;

    const key = player.nextKey;
    const x = spawnX(key, player.slot, this.teamSize);
    const cells = brickCells(key, 0, x, SPAWN_Y);

    if (collidesGrid(team.grid, this.width, this.height, cells)) {
      this.noteBlocked(team, pending, player);
      return;
    }
    const occupied = this.otherOccupied(team, player.id);
    if (collidesOccupied(team.grid, this.width, this.height, cells, occupied)) {
      this.noteBlocked(team, pending, player);
      return;
    }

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

  private noteBlocked(team: TeamBoard, pending: PendingSpawn, player: PlayerState): void {
    if (pending.blockedAt === 0) pending.blockedAt = this.elapsedMs;
    if (this.elapsedMs - pending.blockedAt < SPAWN_WAIT_MS) return;
    player.blocked = true;
    team.pending.delete(player.id);
    this.pushEvent({
      team: team.id,
      playerId: player.id,
      playerName: player.name,
      color: player.color,
      kind: "blocked",
      text: `${player.name} 的吊塔被堵住了`,
    });
  }

  private drawFromBag(playerId: string): BrickKey {
    let bag = this.bags.get(playerId);
    if (!bag || bag.length === 0) {
      bag = shuffleBag(this.rng);
      this.bags.set(playerId, bag);
    }
    return bag.pop()!;
  }

  private pushEvent(event: Omit<LastEvent, "id" | "at">): void {
    this.events.push({ ...event, id: ++this.eventSeq, at: this.tickCount });
    if (this.events.length > MAX_EVENTS) this.events.shift();
  }

  /** 返回 -1 表示 A 队更好，1 表示 B 队更好，0 表示完全打平。 */
  private compareTeams(): -1 | 0 | 1 {
    const [a, b] = this.teams;
    if (a.correctCells !== b.correctCells) return a.correctCells > b.correctCells ? -1 : 1;
    if (a.wasteCells !== b.wasteCells) return a.wasteCells < b.wasteCells ? -1 : 1;
    return 0;
  }

  private finishCastle(team: TeamId): void {
    if (this.result) return;
    this.result = {
      winner: team,
      reason: "castle",
      coverage: coveragePair(this.teams),
      correctCells: [this.teams[0].correctCells, this.teams[1].correctCells],
      wasteCells: [this.teams[0].wasteCells, this.teams[1].wasteCells],
    };
    this.finalize();
  }

  private finishTimeOrOvertime(): void {
    if (this.result) return;
    const cmp = this.compareTeams();
    if (cmp !== 0) {
      this.result = {
        winner: cmp === -1 ? 0 : 1,
        reason: "time",
        coverage: coveragePair(this.teams),
        correctCells: [this.teams[0].correctCells, this.teams[1].correctCells],
        wasteCells: [this.teams[0].wasteCells, this.teams[1].wasteCells],
      };
      this.finalize();
      return;
    }
    if (!this.overtime) {
      this.overtime = true;
      this.overtimeLeftMs = OVERTIME_MS;
      return;
    }
    this.finishDraw();
  }

  private finishOvertime(team: TeamId): void {
    if (this.result) return;
    this.result = {
      winner: team,
      reason: "overtime",
      coverage: coveragePair(this.teams),
      correctCells: [this.teams[0].correctCells, this.teams[1].correctCells],
      wasteCells: [this.teams[0].wasteCells, this.teams[1].wasteCells],
    };
    this.finalize();
  }

  private finishOvertimeTime(): void {
    if (this.result) return;
    const cmp = this.compareTeams();
    if (cmp === 0) {
      this.finishDraw();
      return;
    }
    this.result = {
      winner: cmp === -1 ? 0 : 1,
      reason: "overtime",
      coverage: coveragePair(this.teams),
      correctCells: [this.teams[0].correctCells, this.teams[1].correctCells],
      wasteCells: [this.teams[0].wasteCells, this.teams[1].wasteCells],
    };
    this.finalize();
  }

  private finishDraw(): void {
    if (this.result) return;
    this.result = {
      winner: null,
      reason: "draw",
      coverage: coveragePair(this.teams),
      correctCells: [this.teams[0].correctCells, this.teams[1].correctCells],
      wasteCells: [this.teams[0].wasteCells, this.teams[1].wasteCells],
    };
    this.finalize();
  }

  private finishSealed(): void {
    if (this.result) return;
    const cmp = this.compareTeams();
    if (cmp === 0) {
      this.finishDraw();
      return;
    }
    this.result = {
      winner: cmp === -1 ? 0 : 1,
      reason: "sealed",
      coverage: coveragePair(this.teams),
      correctCells: [this.teams[0].correctCells, this.teams[1].correctCells],
      wasteCells: [this.teams[0].wasteCells, this.teams[1].wasteCells],
    };
    this.finalize();
  }

  private checkSealed(): void {
    if (this.result) return;
    const sealed = this.teams.every(
      (team) =>
        team.pieces.size === 0 &&
        team.pending.size === 0 &&
        team.players.every((p) => !p.connected || p.blocked)
    );
    if (sealed) this.finishSealed();
  }

  private finalize(): void {
    this.playing = false;
    const all = [...this.playerById.values()];
    const best = all
      .slice()
      .sort(
        (a, b) =>
          b.correctCells - a.correctCells ||
          b.perfectBricks - a.perfectBricks ||
          b.roofCells - a.roofCells ||
          b.operations - a.operations ||
          a.team - b.team ||
          a.slot - b.slot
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
          correctCells: best.correctCells,
          perfectBricks: best.perfectBricks,
        },
      };
    }
  }
}

function resetPlayerStats(player: PlayerState): void {
  player.correctCells = 0;
  player.wasteCells = 0;
  player.bricks = 0;
  player.perfectBricks = 0;
  player.roofCells = 0;
  player.operations = 0;
}

function coveragePercent(correct: number): number {
  return Math.round((correct / CASTLE_TARGET_CELLS) * 1000) / 10;
}

function coveragePair(teams: readonly TeamBoard[]): [number, number] {
  return [coveragePercent(teams[0].correctCells), coveragePercent(teams[1].correctCells)];
}
