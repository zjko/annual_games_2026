import type { BrickKey, Cell } from "./types.js";
import { spawnColumnFor } from "./castle.js";

/**
 * 简化砖块：5 种，全部能放进 3×3。
 *
 * 用户给的是「* 空 / + 实心」的 3×3 草图，归一化后就是下面这些形状：
 *   单砖块  → 1 格
 *   角砖块  → L 形 3 格
 *   竖砖块  → 竖 3 格（转 90° 变横 3 格）
 *   方砖块  → 2×2 4 格
 *   斜砖块  → 对角线 3 格（转 90° 变另一条对角线）
 *
 * 每块保存 4 个旋转态。单砖块和方砖块转起来看起来一样，但旋转仍然算一次操作；
 * 这不会影响落点，只是让「操作大师」统计保持简单。
 */

export type ShapeState = {
  /** 相对包围盒左上角的格子坐标。 */
  cells: readonly Cell[];
  w: number;
  h: number;
};

const BASE: Record<BrickKey, number[][]> = {
  single: [
    [1, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ],
  corner: [
    [1, 0, 0],
    [1, 1, 0],
    [0, 0, 0],
  ],
  bar: [
    [1, 0, 0],
    [1, 0, 0],
    [1, 0, 0],
  ],
  square: [
    [1, 1, 0],
    [1, 1, 0],
    [0, 0, 0],
  ],
  diagonal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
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
  const cells: Cell[] = [];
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

export const BRICK_KEYS: readonly BrickKey[] = [
  "single",
  "corner",
  "bar",
  "square",
  "diagonal",
];

export const BRICK_LABELS: Record<BrickKey, string> = {
  single: "单砖",
  corner: "角砖",
  bar: "竖砖",
  square: "方砖",
  diagonal: "斜砖",
};

export const SHAPES: Record<BrickKey, readonly ShapeState[]> = (() => {
  const out = {} as Record<BrickKey, readonly ShapeState[]>;
  for (const key of BRICK_KEYS) {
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

export function brickCells(
  key: BrickKey,
  rotation: number,
  x: number,
  y: number
): Cell[] {
  const state = SHAPES[key][rotation & 3];
  return state.cells.map((c) => ({ x: x + c.x, y: y + c.y }));
}

/** 出生时以吊塔列为中点；3 格宽的形状会占据 center−1..center+1。 */
export function spawnX(key: BrickKey, slot: number, teamSize: number): number {
  const state = SHAPES[key][0];
  const center = spawnColumnFor(slot, teamSize);
  return center - Math.floor((state.w - 1) / 2);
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

export function shuffleBag(rng: () => number = Math.random): BrickKey[] {
  const bag = [...BRICK_KEYS];
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}
