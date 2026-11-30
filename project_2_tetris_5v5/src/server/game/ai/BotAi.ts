import { LANE_GAP, LANE_WIDTH, type PlayerState } from "../../../shared/types.js";
import { pieceCells } from "../../../shared/tetromino.js";
import {
  clearRows,
  collidesGrid,
  collidesOccupied,
  fullRows,
  type Grid,
} from "../board.js";
import type { Piece, TeamBoard } from "../types.js";
import {
  DEFAULT_BOT_WEIGHTS,
  type BotAiApi,
  type BotAiDeps,
  type BotPlan,
  type BotStrategy,
  type BotWeights,
} from "./types.js";

const BOT_ACTION_MS = 90;
const BOT_COORDINATOR_MS = 120;

/**
 * AI 组件：只依赖队伍棋盘、方块和少量操作回调；
 * 具体策略通过 BotStrategy 注册表插拔，match 不再包含 AI 决策代码。
 */
export class BotAi implements BotAiApi {
  private readonly plans = new Map<string, BotPlan>();
  private readonly nextActionAt = new Map<string, number>();
  private readonly nextCoordinatorAt: [number, number] = [0, 0];
  private readonly active = new Map<string, string>();
  private readonly strategy: BotStrategy;
  private readonly weights: BotWeights;

  constructor(
    private readonly deps: BotAiDeps,
    strategy: BotStrategy,
    weights: Partial<BotWeights> = {}
  ) {
    this.strategy = strategy;
    this.weights = { ...DEFAULT_BOT_WEIGHTS, ...weights };
  }

  get width(): number {
    return this.deps.width;
  }

  get height(): number {
    return this.deps.height;
  }

  otherOccupied(team: TeamBoard, exclude: string): Set<number> {
    return this.deps.otherOccupied(team, exclude);
  }

  reset(): void {
    this.plans.clear();
    this.nextActionAt.clear();
    this.active.clear();
    this.nextCoordinatorAt[0] = 0;
    this.nextCoordinatorAt[1] = 0;
  }

  tick(team: TeamBoard, now: number): void {
    const nextAt = this.nextCoordinatorAt[team.id] ?? 0;
    if (now < nextAt) return;
    const result = this.strategy.plan({
      team,
      ai: this,
      plans: this.plans,
      activeId: this.active.get(String(team.id)) ?? null,
    });
    if (result.clearOthers) {
      for (const player of team.players) {
        if (!player.isBot) continue;
        if (!result.plans.some((plan) => plan.piece.playerId === player.id)) {
          this.plans.delete(player.id);
        }
      }
    }
    for (const plan of result.plans) {
      this.plans.set(plan.piece.playerId, plan);
    }
    if (result.activeId !== undefined) {
      if (result.activeId) {
        this.active.set(String(team.id), result.activeId);
      } else {
        this.active.delete(String(team.id));
      }
    }
    this.nextCoordinatorAt[team.id] = now + BOT_COORDINATOR_MS;
  }

  execute(team: TeamBoard, player: PlayerState, now: number): void {
    const piece = team.pieces.get(player.id);
    if (!piece) return;
    const plan = this.plans.get(player.id);
    if (!plan || plan.piece !== piece) return;
    const nextAt = this.nextActionAt.get(player.id) ?? 0;
    if (now < nextAt) return;
    this.nextActionAt.set(player.id, now + BOT_ACTION_MS);

    if (piece.rotation !== plan.rotation) {
      if (this.deps.tryRotate(team, piece)) {
        player.operations += 1;
        this.deps.resetLock(piece);
      } else {
        this.plans.delete(player.id);
      }
      return;
    }
    if (piece.x < plan.x) {
      if (this.deps.tryMove(team, piece, 1, 0)) {
        player.operations += 1;
        this.deps.resetLock(piece);
      } else {
        this.botBlocked(team, player, piece);
      }
    } else if (piece.x > plan.x) {
      if (this.deps.tryMove(team, piece, -1, 0)) {
        player.operations += 1;
        this.deps.resetLock(piece);
      } else {
        this.botBlocked(team, player, piece);
      }
    }
  }

  private botBlocked(team: TeamBoard, player: PlayerState, piece: Piece): void {
    this.plans.delete(player.id);
    if (this.deps.tryRotate(team, piece)) {
      player.operations += 1;
      this.deps.resetLock(piece);
    }
  }

  rightFirst(team: TeamBoard): boolean {
    const bots = team.players
      .filter((p) => p.isBot && p.connected)
      .sort((a, b) => a.slot - b.slot);
    if (bots.length < 2) return false;
    const mid = Math.floor(bots.length / 2);
    const left = bots.slice(0, mid);
    const right = bots.slice(mid);
    return this.botLaneHeight(team, left) > this.botLaneHeight(team, right) + 2;
  }

  private botLaneHeight(team: TeamBoard, players: PlayerState[]): number {
    if (players.length === 0) return 0;
    let total = 0;
    let columns = 0;
    for (const player of players) {
      const start = player.slot * (LANE_WIDTH + LANE_GAP);
      for (
        let x = start;
        x < start + LANE_WIDTH && x < this.deps.width;
        x++
      ) {
        columns++;
        for (let y = 0; y < this.deps.height; y++) {
          if (team.grid[y * this.deps.width + x]) {
            total += this.deps.height - y;
            break;
          }
        }
      }
    }
    return columns === 0 ? 0 : total / columns;
  }

  chooseGroupPlacement(
    team: TeamBoard,
    piece: Piece,
    player: PlayerState,
    baseGrid: Grid,
    holeFirst: boolean
  ): { rotation: number; x: number } {
    const occupied = this.deps.otherOccupied(team, piece.playerId);
    const otherPieces = [...team.pieces.values()].filter(
      (item) => item.playerId !== piece.playerId
    );
    const otherMinX =
      otherPieces.length > 0
        ? Math.min(...otherPieces.map((item) => item.x))
        : this.deps.width;
    const beforeBottomHoles =
      this.deps.width - this.countBottomFilled(team.grid);
    const targetRow = this.botTargetRow(team.grid);
    const currentMax = this.botMaxHeight(team.grid);
    const danger = currentMax >= this.deps.height - 4;
    const targetGaps = new Set<number>();
    for (let x = 0; x < this.deps.width; x++) {
      if (!team.grid[targetRow * this.deps.width + x]) targetGaps.add(x);
    }

    let bestRotation = piece.rotation;
    let bestX = piece.x;
    let bestScore = -Infinity;
    for (let rotation = 0; rotation < 4; rotation++) {
      const shape = pieceCells(piece.key, rotation, 0, 0);
      const minX = -Math.min(...shape.map((c) => c.x));
      const maxX =
        this.deps.width - 1 - Math.max(...shape.map((c) => c.x));
      for (let x = minX; x <= maxX; x++) {
        if (
          collidesGrid(
            team.grid,
            this.deps.width,
            this.deps.height,
            pieceCells(piece.key, rotation, x, 0)
          ) ||
          collidesOccupied(
            team.grid,
            this.deps.width,
            this.deps.height,
            pieceCells(piece.key, rotation, x, 0),
            occupied
          )
        ) {
          continue;
        }
        let y = 0;
        while (
          !collidesGrid(
            team.grid,
            this.deps.width,
            this.deps.height,
            pieceCells(piece.key, rotation, x, y + 1)
          ) &&
          !collidesOccupied(
            team.grid,
            this.deps.width,
            this.deps.height,
            pieceCells(piece.key, rotation, x, y + 1),
            occupied
          )
        ) {
          y++;
        }
        const landed = pieceCells(piece.key, rotation, x, y);
        if (
          !this.botPathClear(team.grid, piece, rotation, x, occupied)
        ) {
          continue;
        }
        const grid = team.grid.slice() as Grid;
        for (const cell of landed) {
          grid[cell.y * this.deps.width + cell.x] = 1;
        }
        const rows = fullRows(grid, this.deps.width, this.deps.height);
        const cleared = clearRows(
          grid,
          this.deps.width,
          this.deps.height,
          rows
        );
        const after = this.botEvaluate(cleared);
        const bottomReduced = Math.max(
          0,
          beforeBottomHoles - after.bottomHoles
        );
        let seam = 0;
        for (const cell of landed) {
          for (const [dx, dy] of [
            [-1, 0],
            [1, 0],
            [0, 1],
          ] as const) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            if (
              nx < 0 ||
              nx >= this.deps.width ||
              ny >= this.deps.height
            ) {
              continue;
            }
            if (team.grid[ny * this.deps.width + nx]) seam++;
            if (occupied.has(ny * this.deps.width + nx)) seam++;
          }
        }
        let virtualSupport = 0;
        for (const cell of landed) {
          for (const [dx, dy] of [
            [-1, 0],
            [1, 0],
            [0, 1],
          ] as const) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            if (
              nx < 0 ||
              nx >= this.deps.width ||
              ny >= this.deps.height
            ) {
              continue;
            }
            if (baseGrid[ny * this.deps.width + nx]) virtualSupport++;
          }
        }
        let rowFill = 0;
        for (const cell of landed) {
          if (cell.y === targetRow && targetGaps.has(cell.x)) rowFill++;
        }
        let holeFill = 0;
        if (holeFirst) {
          for (const cell of landed) {
            if (this.isHoleCell(team.grid, cell.x, cell.y)) holeFill++;
          }
        }
        const crossBlockPenalty = x > otherMinX ? 400 : 0;
        const nextScore = this.botNextBestScore(
          cleared,
          player,
          occupied,
          targetRow
        );
        const score =
          rows.length * (danger ? this.weights.dangerLine : this.weights.line) +
          rowFill * (danger ? this.weights.dangerRowFill : this.weights.rowFill) +
          holeFill * 500 +
          after.bottomFilled *
            (danger ? this.weights.dangerBottom : this.weights.bottom) +
          bottomReduced *
            (danger ? this.weights.dangerBottomReduced : this.weights.bottomReduced) +
          seam * this.weights.seam +
          virtualSupport * this.weights.virtual -
          after.holes * (danger ? this.weights.dangerHoles : this.weights.holes) -
          after.max * (danger ? this.weights.dangerMax : this.weights.max) -
          after.height * (danger ? this.weights.dangerHeight : this.weights.height) -
          after.bump * (danger ? this.weights.dangerBump : this.weights.bump) -
          after.wells * (danger ? this.weights.dangerWells : this.weights.wells) -
          x * this.weights.x -
          crossBlockPenalty +
          nextScore * this.weights.next;
        if (score > bestScore) {
          bestScore = score;
          bestRotation = rotation;
          bestX = x;
        }
      }
    }
    return { rotation: bestRotation, x: bestX };
  }

  private botPathClear(
    grid: Grid,
    piece: Piece,
    rotation: number,
    targetX: number,
    occupied: Set<number>
  ): boolean {
    if (
      collidesGrid(
        grid,
        this.deps.width,
        this.deps.height,
        pieceCells(piece.key, rotation, piece.x, piece.y)
      ) ||
      collidesOccupied(
        grid,
        this.deps.width,
        this.deps.height,
        pieceCells(piece.key, rotation, piece.x, piece.y),
        occupied
      )
    ) {
      return false;
    }
    const step = targetX > piece.x ? 1 : -1;
    for (let x = piece.x; x !== targetX; x += step) {
      const next = pieceCells(piece.key, rotation, x + step, piece.y);
      if (
        collidesGrid(grid, this.deps.width, this.deps.height, next) ||
        collidesOccupied(
          grid,
          this.deps.width,
          this.deps.height,
          next,
          occupied
        )
      ) {
        return false;
      }
    }
    return true;
  }

  private isHoleCell(grid: Grid, x: number, y: number): boolean {
    if (grid[y * this.deps.width + x]) return false;
    for (let yy = y - 1; yy >= 0; yy--) {
      if (grid[yy * this.deps.width + x]) return true;
    }
    return false;
  }

  private botMaxHeight(grid: Grid): number {
    let max = 0;
    for (let x = 0; x < this.deps.width; x++) {
      for (let y = 0; y < this.deps.height; y++) {
        if (grid[y * this.deps.width + x]) {
          max = Math.max(max, this.deps.height - y);
          break;
        }
      }
    }
    return max;
  }

  private countBottomFilled(grid: Grid): number {
    const row = (this.deps.height - 1) * this.deps.width;
    let count = 0;
    for (let x = 0; x < this.deps.width; x++) {
      if (grid[row + x]) count++;
    }
    return count;
  }

  private botTargetRow(grid: Grid): number {
    for (let y = this.deps.height - 1; y >= 0; y--) {
      let filled = 0;
      for (let x = 0; x < this.deps.width; x++) {
        if (grid[y * this.deps.width + x]) filled++;
      }
      if (filled > 0 && filled < this.deps.width) return y;
    }
    return this.deps.height - 1;
  }

  private botNextBestScore(
    grid: Grid,
    player: PlayerState,
    occupied: Set<number>,
    targetRow: number
  ): number {
    const key = player.nextKey;
    const targetGaps = new Set<number>();
    for (let x = 0; x < this.deps.width; x++) {
      if (!grid[targetRow * this.deps.width + x]) targetGaps.add(x);
    }
    const beforeBottomHoles =
      this.deps.width - this.countBottomFilled(grid);
    let best = -Infinity;
    for (let rotation = 0; rotation < 4; rotation++) {
      const shape = pieceCells(key, rotation, 0, 0);
      const minX = -Math.min(...shape.map((c) => c.x));
      const maxX =
        this.deps.width - 1 - Math.max(...shape.map((c) => c.x));
      for (let x = minX; x <= maxX; x++) {
        if (
          collidesGrid(
            grid,
            this.deps.width,
            this.deps.height,
            pieceCells(key, rotation, x, 0)
          ) ||
          collidesOccupied(
            grid,
            this.deps.width,
            this.deps.height,
            pieceCells(key, rotation, x, 0),
            occupied
          )
        ) {
          continue;
        }
        let y = 0;
        while (
          !collidesGrid(
            grid,
            this.deps.width,
            this.deps.height,
            pieceCells(key, rotation, x, y + 1)
          ) &&
          !collidesOccupied(
            grid,
            this.deps.width,
            this.deps.height,
            pieceCells(key, rotation, x, y + 1),
            occupied
          )
        ) {
          y++;
        }
        const landed = pieceCells(key, rotation, x, y);
        const test = grid.slice() as Grid;
        for (const cell of landed) {
          test[cell.y * this.deps.width + cell.x] = 1;
        }
        const rows = fullRows(test, this.deps.width, this.deps.height);
        const cleared = clearRows(
          test,
          this.deps.width,
          this.deps.height,
          rows
        );
        const after = this.botEvaluate(cleared);
        const bottomReduced = Math.max(
          0,
          beforeBottomHoles - after.bottomHoles
        );
        let seam = 0;
        for (const cell of landed) {
          for (const [dx, dy] of [
            [-1, 0],
            [1, 0],
            [0, 1],
          ] as const) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            if (
              nx < 0 ||
              nx >= this.deps.width ||
              ny >= this.deps.height
            ) {
              continue;
            }
            if (grid[ny * this.deps.width + nx]) seam++;
            if (occupied.has(ny * this.deps.width + nx)) seam++;
          }
        }
        let rowFill = 0;
        for (const cell of landed) {
          if (cell.y === targetRow && targetGaps.has(cell.x)) rowFill++;
        }
        const score =
          rows.length * this.weights.line +
          rowFill * this.weights.rowFill +
          after.bottomFilled * this.weights.bottom +
          bottomReduced * this.weights.bottomReduced +
          seam * this.weights.seam -
          after.holes * this.weights.holes -
          after.max * this.weights.max -
          after.height * this.weights.height -
          after.bump * this.weights.bump -
          after.wells * this.weights.wells -
          x * this.weights.x;
        if (score > best) best = score;
      }
    }
    return best === -Infinity ? 0 : best;
  }

  private botEvaluate(grid: Grid): {
    holes: number;
    height: number;
    bump: number;
    max: number;
    bottomFilled: number;
    bottomHoles: number;
    wells: number;
  } {
    const heights: number[] = [];
    let holes = 0;
    let height = 0;
    let bump = 0;
    let max = 0;
    for (let x = 0; x < this.deps.width; x++) {
      let top = -1;
      for (let y = 0; y < this.deps.height; y++) {
        if (grid[y * this.deps.width + x]) {
          top = y;
          break;
        }
      }
      if (top < 0) {
        heights.push(0);
        continue;
      }
      const h = this.deps.height - top;
      heights.push(h);
      height += h;
      max = Math.max(max, h);
      for (let y = top + 1; y < this.deps.height; y++) {
        if (!grid[y * this.deps.width + x]) holes++;
      }
    }
    for (let i = 1; i < heights.length; i++) {
      bump += Math.abs(heights[i] - heights[i - 1]);
    }
    const bottomFilled = this.countBottomFilled(grid);
    let wells = 0;
    for (let x = 1; x < this.deps.width - 1; x++) {
      if (
        heights[x] < heights[x - 1] - 1 &&
        heights[x] < heights[x + 1] - 1
      ) {
        wells++;
      }
    }
    return {
      holes,
      height,
      bump,
      max,
      bottomFilled,
      bottomHoles: this.deps.width - bottomFilled,
      wells,
    };
  }
}

