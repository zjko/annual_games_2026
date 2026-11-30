/** 棋盘格：0 = 空，1..10 = ROSTER 颜色下标 + 1。 */
export type Grid = Uint8Array;

export type Cell = { x: number; y: number };

export function createGrid(width: number, height: number): Grid {
  return new Uint8Array(width * height);
}

export function idx(width: number, x: number, y: number): number {
  return y * width + x;
}

export function getCell(grid: Grid, width: number, x: number, y: number): number {
  return grid[idx(width, x, y)];
}

/** 与静态棋盘 + 边界碰撞（不允许 y < 0）。 */
export function collidesGrid(
  grid: Grid,
  width: number,
  height: number,
  cells: readonly Cell[]
): boolean {
  for (const { x, y } of cells) {
    if (x < 0 || x >= width || y < 0 || y >= height) return true;
    if (grid[idx(width, x, y)] !== 0) return true;
  }
  return false;
}

/** 与棋盘 + 其他正在下落的方块碰撞。 */
export function collidesOccupied(
  grid: Grid,
  width: number,
  height: number,
  cells: readonly Cell[],
  occupied: ReadonlySet<number>
): boolean {
  for (const { x, y } of cells) {
    if (x < 0 || x >= width || y < 0 || y >= height) return true;
    if (grid[idx(width, x, y)] !== 0) return true;
    if (occupied.has(idx(width, x, y))) return true;
  }
  return false;
}

export function lockCells(
  grid: Grid,
  width: number,
  cells: readonly Cell[],
  value: number
): void {
  for (const { x, y } of cells) grid[idx(width, x, y)] = value;
}

/** 返回所有填满的行号（升序）。 */
export function fullRows(grid: Grid, width: number, height: number): number[] {
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    let full = true;
    const start = y * width;
    for (let x = 0; x < width; x++) {
      if (grid[start + x] === 0) {
        full = false;
        break;
      }
    }
    if (full) rows.push(y);
  }
  return rows;
}

/** 移除指定行，上方整体下落；返回新棋盘。 */
export function clearRows(
  grid: Grid,
  width: number,
  height: number,
  rows: readonly number[]
): Grid {
  if (rows.length === 0) return grid;
  const drop = new Set(rows);
  const kept: number[][] = [];
  for (let y = 0; y < height; y++) {
    if (drop.has(y)) continue;
    kept.push(Array.from(grid.subarray(y * width, (y + 1) * width)));
  }
  const next = new Uint8Array(width * height);
  const offset = height - kept.length;
  for (let i = 0; i < kept.length; i++) {
    next.set(kept[i], (i + offset) * width);
  }
  return next;
}

/** 把一个方块的所有格子放进 occupied 集合，供下一块碰撞检测。 */
export function addOccupied(occupied: Set<number>, width: number, cells: readonly Cell[]): void {
  for (const { x, y } of cells) occupied.add(idx(width, x, y));
}
