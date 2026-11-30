import type { PieceKey } from "./types.js";
import { LANE_WIDTH, laneStart } from "./types.js";

/**
 * 标准 7 种方块：O / T / S / Z / J / L / I。
 * 前 6 种能放进 3×3；I 是 4×1 / 1×4 的标准长条。
 * 每种方块保存 4 个旋转态；S/Z/O 会有重复态，但按「按一次转一格」使用没问题。
 */

export type ShapeState = {
  /** 相对包围盒左上角的格子坐标。 */
  cells: readonly { x: number; y: number }[];
  w: number;
  h: number;
};

const BASE: Record<PieceKey, number[][]> = {
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
};

function rotateMatrix(m: number[][]): number[][] {
  const n = m.length;
  const out = Array.from({ length: n }, () => Array<number>(n).fill(0));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) out[r][c] = m[n - 1 - c][r];
  }
  return out;
}

function normalize(m: number[][]): ShapeState {
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < m.length; y++) {
    for (let x = 0; x < m[y].length; x++) {
      if (m[y][x]) cells.push({ x, y });
    }
  }
  const minX = Math.min(...cells.map((c) => c.x));
  const minY = Math.min(...cells.map((c) => c.y));
  const normalized = cells.map((c) => ({ x: c.x - minX, y: c.y - minY }));
  const w = Math.max(...normalized.map((c) => c.x)) + 1;
  const h = Math.max(...normalized.map((c) => c.y)) + 1;
  return { cells: normalized, w, h };
}

export const PIECE_KEYS: readonly PieceKey[] = ["O", "T", "S", "Z", "J", "L", "I"];

export const SHAPES: Record<PieceKey, readonly ShapeState[]> = (() => {
  const out = {} as Record<PieceKey, readonly ShapeState[]>;
  for (const key of PIECE_KEYS) {
    let m = BASE[key];
    const states: ShapeState[] = [];
    for (let i = 0; i < 4; i++) {
      states.push(normalize(m));
      m = rotateMatrix(m);
    }
    out[key] = states;
  }
  return out;
})();

export function pieceCells(
  key: PieceKey,
  rotation: number,
  x: number,
  y: number
): { x: number; y: number }[] {
  const state = SHAPES[key][rotation & 3];
  return state.cells.map((c) => ({ x: x + c.x, y: y + c.y }));
}

/** 出生时在 4 格车道里居中；I 横向正好占满 4 格车道。 */
export function spawnX(key: PieceKey, slot: number): number {
  const state = SHAPES[key][0];
  return laneStart(slot) + Math.max(0, Math.floor((LANE_WIDTH - state.w) / 2));
}

export const SPAWN_Y = 0;

/** 旋转时依次尝试的偏移；不往下踢，只允许向上/左右平移。 */
export const KICKS: readonly (readonly [number, number])[] = [
  [0, 0],
  [-1, 0],
  [1, 0],
  [-2, 0],
  [2, 0],
  [0, -1],
  [-1, -1],
  [1, -1],
];

export function shuffleBag(rng: () => number = Math.random): PieceKey[] {
  const bag = [...PIECE_KEYS];
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}
