import type { PlayerState } from "../../../shared/types.js";
import type { Grid } from "../board.js";
import type { Piece, TeamBoard } from "../types.js";

export type BotStrategyId = "structural";

export type BotPlan = { piece: Piece; rotation: number; x: number };

export type BotPlanResult = {
  plans: BotPlan[];
  activeId?: string | null;
  clearOthers?: boolean;
};

export type BotWeights = {
  line: number;
  rowFill: number;
  bottom: number;
  bottomReduced: number;
  seam: number;
  virtual: number;
  holes: number;
  max: number;
  height: number;
  bump: number;
  wells: number;
  x: number;
  crossBlock: number;
  next: number;
  dangerLine: number;
  dangerRowFill: number;
  dangerBottom: number;
  dangerBottomReduced: number;
  dangerHoles: number;
  dangerMax: number;
  dangerHeight: number;
  dangerBump: number;
  dangerWells: number;
};

export const DEFAULT_BOT_WEIGHTS: BotWeights = {
  line: 1400,
  rowFill: 250,
  bottom: 180,
  bottomReduced: 180,
  seam: 25,
  virtual: 18,
  holes: 140,
  max: 8,
  height: 6,
  bump: 10,
  wells: 100,
  x: 6,
  crossBlock: 400,
  next: 0.25,
  dangerLine: 2200,
  dangerRowFill: 500,
  dangerBottom: 180,
  dangerBottomReduced: 300,
  dangerHoles: 220,
  dangerMax: 40,
  dangerHeight: 12,
  dangerBump: 16,
  dangerWells: 180,
};

/** 策略能调用的引擎能力；策略文件只依赖这个接口。 */
export interface BotAiApi {
  readonly width: number;
  readonly height: number;
  otherOccupied(team: TeamBoard, exclude: string): Set<number>;
  rightFirst(team: TeamBoard): boolean;
  chooseGroupPlacement(
    team: TeamBoard,
    piece: Piece,
    player: PlayerState,
    baseGrid: Grid,
    holeFirst: boolean
  ): { rotation: number; x: number };
}

export type BotStrategyInput = {
  team: TeamBoard;
  ai: BotAiApi;
  plans: ReadonlyMap<string, BotPlan>;
  activeId: string | null;
};

export type BotStrategy = {
  id: BotStrategyId;
  label: string;
  plan(input: BotStrategyInput): BotPlanResult;
};

export type BotAiDeps = {
  width: number;
  height: number;
  otherOccupied(team: TeamBoard, exclude: string): Set<number>;
  tryRotate(team: TeamBoard, piece: Piece): boolean;
  tryMove(team: TeamBoard, piece: Piece, dx: number, dy: number): boolean;
  resetLock(piece: Piece): void;
};
