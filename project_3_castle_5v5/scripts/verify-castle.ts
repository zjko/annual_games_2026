import { CastleMatch } from "../src/server/game/match.js";
import {
  collidesGrid,
  collidesOccupied,
  createGrid,
  idx,
} from "../src/server/game/board.js";
import {
  BRICK_KEYS,
  SHAPES,
  brickCells,
  shuffleBag,
  spawnX,
} from "../src/shared/bricks.js";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  CASTLE_ASCII,
  CASTLE_CELLS,
  CASTLE_MASK,
  CASTLE_TARGET_CELLS,
  REGION,
  SPAWN_COLUMNS,
  isCastleCell,
  spawnColumnFor,
  spawnColumnsFor,
} from "../src/shared/castle.js";
import { assignTitles } from "../src/shared/titles.js";
import {
  ROSTER,
  type BrickKey,
  type PlayerState,
  type TeamId,
} from "../src/shared/types.js";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed += 1;
    console.log(`  ✓ ${name}${detail ? `（${detail}）` : ""}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? `（${detail}）` : ""}`);
  }
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeTeam(size: number, team: TeamId): PlayerState[] {
  return Array.from({ length: size }, (_, slot) => {
    const roster = ROSTER[slot % ROSTER.length];
    return {
      id: `${team}-${slot}`,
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
  });
}

function newMatch(size = 1, seed = 1, teamSize?: number): CastleMatch {
  const match = new CastleMatch(makeTeam(size, 0), makeTeam(size, 1), {
    rng: mulberry32(seed),
  });
  match.begin();
  return match;
}

/** 直接锁定一个单砖块，方便测试计分和胜利条件。 */
function lockSingle(match: CastleMatch, teamIndex: 0 | 1, playerIndex: number, x: number, y: number): void {
  const team = (match as any).teams[teamIndex];
  const player = team.players[playerIndex] as PlayerState;
  team.pieces.clear();
  team.pending.clear();
  const piece = {
    playerId: player.id,
    key: "single" as BrickKey,
    rotation: 0,
    x,
    y,
    fallMs: 0,
    lockMs: 0,
    lockResets: 0,
  };
  team.pieces.set(player.id, piece);
  (match as any).lockPiece(team, piece, player);
}

/** 先把城堡铺满，只留一个目标格。 */
function fillCastleExcept(match: CastleMatch, teamIndex: 0 | 1, except?: { x: number; y: number }): void {
  const team = (match as any).teams[teamIndex];
  team.grid = createGrid(BOARD_WIDTH, BOARD_HEIGHT);
  let count = 0;
  for (const cell of CASTLE_CELLS) {
    if (except && cell.x === except.x && cell.y === except.y) continue;
    team.grid[idx(BOARD_WIDTH, cell.x, cell.y)] = 1;
    count += 1;
  }
  team.correctCells = count;
  team.wasteCells = 0;
}

console.log("【砖块】");
check("5 种简化砖块", BRICK_KEYS.length === 5, BRICK_KEYS.join(" / "));
let brickOk = true;
const expectedCells: Record<BrickKey, number> = {
  single: 1,
  corner: 3,
  bar: 3,
  square: 4,
  diagonal: 3,
};
for (const key of BRICK_KEYS) {
  for (const state of SHAPES[key]) {
    if (state.cells.length !== expectedCells[key] || state.w > 3 || state.h > 3) brickOk = false;
  }
}
check("每个旋转态格数正确且不超过 3×3", brickOk);
check(
  "角砖/竖砖/方砖/斜砖和草图一致",
  SHAPES.corner[0].cells.length === 3 &&
    SHAPES.bar[0].cells.length === 3 &&
    SHAPES.square[0].cells.length === 4 &&
    SHAPES.diagonal[0].cells.length === 3
);
let bagOk = true;
for (let i = 0; i < 120; i++) {
  const bag = shuffleBag(mulberry32(i + 1));
  if (bag.length !== 5 || new Set(bag).size !== 5) bagOk = false;
}
check("5-bag 每轮 5 种各一个", bagOk);

console.log("\n【城堡蓝图】");
check(
  "棋盘 23×26，目标 296 格",
  BOARD_WIDTH === 23 && BOARD_HEIGHT === 26 && CASTLE_TARGET_CELLS === 296,
  `${BOARD_WIDTH}×${BOARD_HEIGHT}，${CASTLE_TARGET_CELLS} 格`
);
check(
  "ASCII 蓝图 26 行 × 23 列",
  CASTLE_ASCII.split("\n").length === BOARD_HEIGHT &&
    CASTLE_ASCII.split("\n").every((line) => line.length === BOARD_WIDTH)
);
let symmetric = true;
for (let y = 0; y < BOARD_HEIGHT; y++) {
  for (let x = 0; x < BOARD_WIDTH; x++) {
    if (CASTLE_MASK[y * BOARD_WIDTH + x] !== CASTLE_MASK[y * BOARD_WIDTH + (BOARD_WIDTH - 1 - x)]) {
      symmetric = false;
    }
  }
}
check("城堡左右对称", symmetric);
let supported = true;
let minY = BOARD_HEIGHT;
let maxY = 0;
for (const cell of CASTLE_CELLS) {
  minY = Math.min(minY, cell.y);
  maxY = Math.max(maxY, cell.y);
  // 每个格子下面必须有承重的目标格；最底行可以落地。
  if (cell.y < BOARD_HEIGHT - 1 && CASTLE_MASK[(cell.y + 1) * BOARD_WIDTH + cell.x] === REGION.EMPTY) {
    supported = false;
  }
  if (cell.x < 1 || cell.x > BOARD_WIDTH - 2) supported = false;
}
check(
  "城堡没有悬空格，左右各留 1 格边距",
  supported,
  `y ${minY}..${maxY}`
);
check(
  "出生行（y=0..2）不压城堡",
  Array.from({ length: 3 }, (_, y) =>
    Array.from({ length: BOARD_WIDTH }, (_, x) => isCastleCell(x, y))
  )
    .flat()
    .every((v) => !v)
);
check(
  "区域码：石墙 / 屋顶 / 金顶 / 基座都存在",
  CASTLE_MASK.includes(REGION.WALL) &&
    CASTLE_MASK.includes(REGION.ROOF) &&
    CASTLE_MASK.includes(REGION.GOLD) &&
    CASTLE_MASK.includes(REGION.BASE)
);
check(
  "五座吊塔 2 / 6 / 11 / 16 / 20，5 人时全用",
  SPAWN_COLUMNS.join(",") === "2,6,11,16,20" &&
    spawnColumnsFor(5).join(",") === "2,6,11,16,20"
);
check(
  "1～4 人时用对称子集",
  spawnColumnsFor(1).join(",") === "11" &&
    spawnColumnsFor(2).join(",") === "6,16" &&
    spawnColumnsFor(3).join(",") === "2,11,20" &&
    spawnColumnsFor(4).join(",") === "2,6,16,20"
);

console.log("\n【棋盘 / 碰撞】");
const W = BOARD_WIDTH;
const H = BOARD_HEIGHT;
let grid = createGrid(W, H);
grid[idx(W, 5, 25)] = 1;
check(
  "静态棋盘碰撞",
  collidesGrid(grid, W, H, [{ x: 5, y: 25 }]) &&
    !collidesGrid(grid, W, H, [{ x: 5, y: 24 }])
);
const occupied = new Set([idx(W, 4, 3)]);
check(
  "别人正在下的砖块也会挡路",
  collidesOccupied(grid, W, H, [{ x: 4, y: 3 }], occupied) &&
    !collidesOccupied(grid, W, H, [{ x: 3, y: 3 }], occupied)
);
let fitOk = true;
for (const center of SPAWN_COLUMNS) {
  for (const key of BRICK_KEYS) {
    const state = SHAPES[key][0];
    if (state.w < 3) continue;
    const x = spawnX(key, SPAWN_COLUMNS.indexOf(center), 5);
    if (x < 0 || x + state.w > W) fitOk = false;
  }
}
check("3 格宽砖块在五座吊塔里都放得下", fitOk);

console.log("\n【一局流程】");
const m1 = newMatch(1, 3);
const m1team = (m1 as any).teams[0];
const m1player = m1team.players[0] as PlayerState;
m1team.pieces.clear();
m1team.pending.clear();
const dropPiece = {
  playerId: m1player.id,
  key: "single" as BrickKey,
  rotation: 0,
  x: 11,
  y: 0,
  fallMs: 0,
  lockMs: 0,
  lockResets: 0,
};
m1team.pieces.set(m1player.id, dropPiece);
m1.hardDrop(m1player.id);
check(
  "直落会一路落到底并锁定",
  m1team.grid[idx(W, 11, 25)] === m1player.colorIndex + 1 &&
    m1team.grid[idx(W, 11, 24)] === 0,
  "落在中央塔基座"
);
check(
  "落在蓝图内：正确砖块 +1、完美砖块 +1",
  m1player.correctCells === 1 &&
    m1player.wasteCells === 0 &&
    m1player.perfectBricks === 1 &&
    m1team.correctCells === 1
);

const m2 = newMatch(1, 4);
const m2team = (m2 as any).teams[1];
const m2player = m2team.players[0] as PlayerState;
m2team.pieces.clear();
m2team.pending.clear();
const wastePiece = {
  playerId: m2player.id,
  key: "single" as BrickKey,
  rotation: 0,
  x: 0,
  y: 0,
  fallMs: 0,
  lockMs: 0,
  lockResets: 0,
};
m2team.pieces.set(m2player.id, wastePiece);
m2.hardDrop(m2player.id);
check(
  "落在蓝图外：变废料，不计城堡",
  m2player.wasteCells === 1 &&
    m2player.correctCells === 0 &&
    m2team.wasteCells === 1 &&
    m2player.perfectBricks === 0
);

const m3 = newMatch(1, 5);
const m3team = (m3 as any).teams[0];
for (let x = 0; x < W; x++) m3team.grid[idx(W, x, 25)] = 1;
lockSingle(m3, 0, 0, 0, 24);
check(
  "没有消行：填满一整行后棋盘仍然保留",
  m3team.grid[idx(W, 0, 25)] === 1 && m3team.grid[idx(W, 11, 25)] === 1
);

// 胜利：只差最后一格
const m4 = newMatch(1, 6);
const last = CASTLE_CELLS[CASTLE_CELLS.length - 1];
fillCastleExcept(m4, 0, last);
lockSingle(m4, 0, 0, last.x, last.y);
check(
  "堆满 100% 立即获胜（castle）",
  m4.matchResult?.reason === "castle" && m4.matchResult?.winner === 0,
  `${last.x},${last.y}`
);

// 时间到：完整度决胜
const m5 = newMatch(1, 7);
(m5 as any).teams[0].correctCells = 20;
(m5 as any).teams[1].correctCells = 10;
(m5 as any).timeLeftMs = 1;
m5.tick(16);
check(
  "2:30 时间到，完整度高的队伍胜",
  m5.matchResult?.reason === "time" && m5.matchResult?.winner === 0,
  `${m5.matchResult?.coverage.join("% : ")}%`
);

// 同完整度：废料少者胜
const m6 = newMatch(1, 8);
(m6 as any).teams[0].correctCells = 20;
(m6 as any).teams[1].correctCells = 20;
(m6 as any).teams[0].wasteCells = 3;
(m6 as any).teams[1].wasteCells = 1;
(m6 as any).timeLeftMs = 1;
m6.tick(16);
check(
  "完整度相同，废料少的队伍胜",
  m6.matchResult?.reason === "time" && m6.matchResult?.winner === 1
);

// 完全打平：加时
const m7 = newMatch(1, 9);
(m7 as any).teams[0].correctCells = 20;
(m7 as any).teams[1].correctCells = 20;
(m7 as any).timeLeftMs = 1;
m7.tick(16);
check(
  "完全打平进入 30 秒加时",
  m7.snapshot().overtime && m7.matchResult === null,
  `加时剩余 ${m7.snapshot().timeLeftMs}ms`
);
const overtimeTarget = CASTLE_CELLS[CASTLE_CELLS.length - 1];
lockSingle(m7, 0, 0, overtimeTarget.x, overtimeTarget.y);
check(
  "加时赛先补上一块城堡砖者胜",
  m7.matchResult?.reason === "overtime" && m7.matchResult?.winner === 0
);

const m8 = newMatch(1, 10);
(m8 as any).teams[0].correctCells = 20;
(m8 as any).teams[1].correctCells = 20;
(m8 as any).timeLeftMs = 1;
m8.tick(16);
(m8 as any).overtimeLeftMs = 1;
m8.tick(16);
check("加时结束仍完全相同 → 平局", m8.matchResult?.reason === "draw" && m8.matchResult?.winner === null);

// 出生吊塔被堵
const m9 = newMatch(1, 11);
const m9team = (m9 as any).teams[0];
const m9player = m9team.players[0] as PlayerState;
m9team.pieces.clear();
m9team.pending.clear();
for (let y = 0; y < 3; y++) {
  for (let x = 0; x < W; x++) m9team.grid[idx(W, x, y)] = 1;
}
(m9 as any).scheduleSpawn(m9team, m9player.id, 0);
for (let i = 0; i < 300; i++) m9.tick(16.667);
check(
  "出生格被堵 4 秒后标记为「被堵」，不直接判负",
  m9player.blocked && m9.matchResult === null
);

// 移动 / 旋转统计
const m10 = newMatch(1, 12);
const m10team = (m10 as any).teams[0];
const m10player = m10team.players[0] as PlayerState;
const beforeOps = m10player.operations;
m10.setDir(m10player.id, -1);
m10.setDir(m10player.id, 0);
m10.rotate(m10player.id);
m10.tick(16);
check("左右移动 + 旋转计入操作数", m10player.operations > beforeOps, `${beforeOps} → ${m10player.operations}`);

// 直落落在别人正在下的砖块上：先等待，不锁出悬空格
const m12 = newMatch(2, 14);
const m12team = (m12 as any).teams[0];
const [pA, pB] = m12team.players as PlayerState[];
m12team.pieces.clear();
m12team.pending.clear();
const pieceA = {
  playerId: pA.id,
  key: "single" as BrickKey,
  rotation: 0,
  x: 11,
  y: 24,
  fallMs: 0,
  lockMs: 0,
  lockResets: 0,
};
const pieceB = {
  playerId: pB.id,
  key: "single" as BrickKey,
  rotation: 0,
  x: 11,
  y: 0,
  fallMs: 0,
  lockMs: 0,
  lockResets: 0,
};
m12team.pieces.set(pA.id, pieceA);
m12team.pieces.set(pB.id, pieceB);
m12.hardDrop(pB.id);
check(
  "直落停在活动块上时不锁定，也不产生悬空格",
  m12team.grid[idx(W, 11, 24)] === 0 &&
    m12team.grid[idx(W, 11, 25)] === 0 &&
    m12team.pieces.has(pB.id) &&
    pieceB.y === 23
);
(m12 as any).lockPiece(m12team, pieceA, pA);
for (let i = 0; i < 6; i++) m12.tick(100);
check(
  "下方活动块落定后，上面的砖块再正常锁定",
  m12team.grid[idx(W, 11, 24)] === pA.colorIndex + 1 &&
    m12team.grid[idx(W, 11, 23)] === pB.colorIndex + 1
);

console.log("\n【称号】");
const titleTeam = makeTeam(5, 0);
titleTeam[0].correctCells = 40;
titleTeam[1].perfectBricks = 9;
titleTeam[2].roofCells = 12;
titleTeam[3].operations = 30;
const titled = assignTitles(titleTeam);
const titleById = new Map(titled.map((p) => [p.id, p.title]));
check(
  "5v5 一人一个称号",
  new Set(titled.map((p) => p.title)).size === 5,
  titled.map((p) => `${p.name}:${p.titleLabel}`).join(" ")
);
check(
  "称号按统计分配（建筑师 / 完美 / 塔尖 / 快手 / 关键拼图）",
  titleById.get(titleTeam[0].id) === "architect" &&
    titleById.get(titleTeam[1].id) === "perfect" &&
    titleById.get(titleTeam[2].id) === "spire" &&
    titleById.get(titleTeam[3].id) === "actions" &&
    titleById.get(titleTeam[4].id) === "cornerstone"
);

console.log("\n【快照】");
const m11 = newMatch(5, 13);
const full = m11.snapshot();
const light = m11.lightSnapshot();
check(
  "5v5：两队各 5 块同时在场，棋盘 23×26",
  ((m11 as any).teams[0].pieces.size === 5 &&
    (m11 as any).teams[1].pieces.size === 5 &&
    full.boardWidth === 23 &&
    full.boardHeight === 26)
);
check(
  "大屏快照带棋盘、下落块和 ghost",
  Array.isArray(full.teams[0].board) &&
    full.teams[0].board!.length === 23 * 26 &&
    (full.teams[0].active?.length ?? 0) === 5 &&
    (full.teams[0].active?.[0].ghost.length ?? 0) > 0
);
check(
  "手柄快照不带棋盘 / 下落块（省 4G 流量）",
  light.teams[0].board === undefined && light.teams[0].active === undefined
);
check(
  "两队颜色名单相同（A队小红 / B队小红）",
  full.teams[0].players[0].name === "小红" && full.teams[1].players[0].name === "小红"
);
check(
  "覆盖率 = 正确格 / 296",
  Math.abs(full.teams[0].coverage - (full.teams[0].correctCells / CASTLE_TARGET_CELLS) * 100) < 0.11
);

const allPlayers = full.teams.flatMap((t) => t.players);
check(
  "5v5 每人都有下一块 / 连线和被堵状态",
  allPlayers.length === 10 &&
    allPlayers.every((p) => BRICK_KEYS.includes(p.nextKey)) &&
    allPlayers.every((p) => p.connected === true && p.blocked === false)
);

console.log(`\n共 ${passed + failed} 项，${failed} 项失败`);
process.exit(failed > 0 ? 1 : 0);
