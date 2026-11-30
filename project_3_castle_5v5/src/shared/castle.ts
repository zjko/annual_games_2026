/**
 * 城堡蓝图：把参考图里的迪士尼城堡先像素化成 23×26 的格子，再「砖块化」，
 * 去掉地面和风景，只保留城堡本体。
 *
 * 棋盘 23 列 × 26 行；城堡占 x=1..21、y=8..25，共 21×18 格，目标 296 格。
 * 五座塔从左到右：外塔 3 格、内塔 3 格、中央主塔 5 格、内塔 3 格、外塔 3 格，
 * 塔与塔之间用 1 格宽的城墙连接。每座塔的顶部都是 3 格宽，保证 3×3 砖块能放进去。
 *
 * 区域码只影响画面材质，不影响判定：
 *   WALL 石墙 / ROOF 蓝屋顶 / GOLD 金色塔尖 / BASE 深色基座
 */

export const BOARD_WIDTH = 23;
export const BOARD_HEIGHT = 26;

export const REGION = {
  EMPTY: 0,
  WALL: 1,
  ROOF: 2,
  GOLD: 3,
  BASE: 4,
} as const;

export type Region = (typeof REGION)[keyof typeof REGION];

function createCastleMask(): Uint8Array {
  const mask = new Uint8Array(BOARD_WIDTH * BOARD_HEIGHT);

  const paint = (x0: number, x1: number, y0: number, y1: number, value: number): void => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (x < 0 || x >= BOARD_WIDTH || y < 0 || y >= BOARD_HEIGHT) continue;
        mask[y * BOARD_WIDTH + x] = value;
      }
    }
  };

  // 两侧外塔：蓝屋顶 + 石墙 + 深色基座
  for (const [x0, x1] of [
    [1, 3],
    [19, 21],
  ]) {
    paint(x0, x1, 12, 12, REGION.ROOF);
    paint(x0, x1, 13, 24, REGION.WALL);
    paint(x0, x1, 25, 25, REGION.BASE);
  }

  // 两侧内塔：比外塔高两层
  for (const [x0, x1] of [
    [5, 7],
    [15, 17],
  ]) {
    paint(x0, x1, 10, 10, REGION.ROOF);
    paint(x0, x1, 11, 24, REGION.WALL);
    paint(x0, x1, 25, 25, REGION.BASE);
  }

  // 中央主塔：金色塔尖 + 蓝屋顶 + 5 格宽石墙
  paint(10, 12, 8, 8, REGION.GOLD);
  paint(9, 13, 9, 9, REGION.ROOF);
  paint(9, 13, 10, 24, REGION.WALL);
  paint(9, 13, 25, 25, REGION.BASE);

  // 塔与塔之间的城墙（比塔低，形成错落的天际线）
  // 外塔-内塔之间
  paint(4, 4, 20, 24, REGION.WALL);
  paint(4, 4, 25, 25, REGION.BASE);
  paint(18, 18, 20, 24, REGION.WALL);
  paint(18, 18, 25, 25, REGION.BASE);
  // 内塔-主塔之间
  paint(8, 8, 18, 24, REGION.WALL);
  paint(8, 8, 25, 25, REGION.BASE);
  paint(14, 14, 18, 24, REGION.WALL);
  paint(14, 14, 25, 25, REGION.BASE);

  return mask;
}

export const CASTLE_MASK = createCastleMask();

export type CastleCell = { x: number; y: number; region: Region };

export const CASTLE_CELLS: readonly CastleCell[] = (() => {
  const cells: CastleCell[] = [];
  for (let y = 0; y < BOARD_HEIGHT; y++) {
    for (let x = 0; x < BOARD_WIDTH; x++) {
      const region = CASTLE_MASK[y * BOARD_WIDTH + x];
      if (region !== REGION.EMPTY) cells.push({ x, y, region: region as Region });
    }
  }
  return cells;
})();

export const CASTLE_TARGET_CELLS = CASTLE_CELLS.length;

export function isCastleCell(x: number, y: number): boolean {
  if (x < 0 || x >= BOARD_WIDTH || y < 0 || y >= BOARD_HEIGHT) return false;
  return CASTLE_MASK[y * BOARD_WIDTH + x] !== REGION.EMPTY;
}

export function castleRegionAt(x: number, y: number): Region {
  if (x < 0 || x >= BOARD_WIDTH || y < 0 || y >= BOARD_HEIGHT) return REGION.EMPTY;
  return CASTLE_MASK[y * BOARD_WIDTH + x] as Region;
}

const ASCII_CHARS = [".", "#", "R", "G", "B"] as const;

/** 设计文档 / 调试用的 ASCII 蓝图：. 空 / # 石墙 / R 蓝屋顶 / G 金顶 / B 基座。 */
export const CASTLE_ASCII: string = Array.from({ length: BOARD_HEIGHT }, (_, y) =>
  Array.from({ length: BOARD_WIDTH }, (_, x) => ASCII_CHARS[CASTLE_MASK[y * BOARD_WIDTH + x]])
    .join("")
).join("\n");

/**
 * 五台吊塔的出生列。3 格宽的砖块会以这一列为中心左右展开：
 * 2 → x=1..3，6 → x=5..7，11 → x=10..12，16 → x=15..17，20 → x=19..21。
 * 五列全部落在塔身中间，不会一开始就压在城墙/空地上。
 */
export const SPAWN_COLUMNS = [2, 6, 11, 16, 20] as const;

/** 1～5 人时使用对称的吊塔子集，方便本地 1v1/2v2 试玩。 */
export function spawnColumnsFor(teamSize: number): number[] {
  const n = Math.max(1, Math.min(5, teamSize));
  switch (n) {
    case 1:
      return [11];
    case 2:
      return [6, 16];
    case 3:
      return [2, 11, 20];
    case 4:
      return [2, 6, 16, 20];
    default:
      return [...SPAWN_COLUMNS];
  }
}

export function spawnColumnFor(slot: number, teamSize: number): number {
  const columns = spawnColumnsFor(teamSize);
  return columns[slot] ?? columns[columns.length - 1] ?? 11;
}

/**
 * 纯装饰：窗户。只有对应格子已经被正确填上时才画，不参与判定。
 * 这些坐标都落在 WALL 区域。
 */
export const CASTLE_WINDOWS: readonly { x: number; y: number }[] = [
  { x: 11, y: 12 },
  { x: 10, y: 15 },
  { x: 12, y: 15 },
  { x: 11, y: 18 },
  { x: 11, y: 21 },
  { x: 6, y: 15 },
  { x: 16, y: 15 },
  { x: 6, y: 20 },
  { x: 16, y: 20 },
  { x: 2, y: 18 },
  { x: 20, y: 18 },
];

/** 纯装饰：中央城门（3 格宽 × 3 格高，覆盖在已填好的墙面上）。 */
export const CASTLE_GATE = { x0: 10, x1: 12, y0: 23, y1: 25 } as const;

/** 纯装饰：塔顶旗帜。flag 有颜色，pole 从旗子底部向下画。 */
export const CASTLE_FLAGS: readonly {
  x: number;
  y: number;
  color: string;
  label: string;
}[] = [
  { x: 11, y: 7, color: "#FFD23F", label: "主塔" },
  { x: 6, y: 9, color: "#FF5A5F", label: "左内塔" },
  { x: 16, y: 9, color: "#3D9BFF", label: "右内塔" },
  { x: 2, y: 11, color: "#4CD97B", label: "左外塔" },
  { x: 20, y: 11, color: "#FF7AD9", label: "右外塔" },
];
