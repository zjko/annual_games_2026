import { TetrisMatch, applyLineClearScore } from "../src/server/game/match.js";
import { GameRoom } from "../src/server/game/room.js";
import {
  clearRows,
  collidesGrid,
  collidesOccupied,
  createGrid,
  fullRows,
  idx,
} from "../src/server/game/board.js";
import {
  PIECE_KEYS,
  pieceCells,
  SHAPES,
  shuffleBag,
  spawnX,
} from "../src/shared/tetromino.js";
import { assignTitles } from "../src/shared/titles.js";
import { TEAM_NAME_POOL } from "../src/shared/team-names.js";
import {
  boardWidthFor,
  LANE_GAP,
  LANE_WIDTH,
  ROSTER,
  type PieceKey,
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
      score: 0,
      lines: 0,
      triggeredLines: 0,
      cellsPlaced: 0,
      assistLines: 0,
      operations: 0,
      ready: false,
      connected: true,
      nextKey: "O" as PieceKey,
    };
  });
}

console.log("【方块】");
check("7 种标准方块（含 I）", PIECE_KEYS.length === 7 && (PIECE_KEYS as string[]).includes("I"));
let shapeOk = true;
for (const key of PIECE_KEYS) {
  for (const state of SHAPES[key]) {
    if (state.cells.length !== 4) shapeOk = false;
    if (key !== "I" && (state.w > 3 || state.h > 3)) shapeOk = false;
    if (key === "I" && state.w > 4 && state.h > 4) shapeOk = false;
  }
}
check("每个旋转态 4 格；I 允许 4×1 / 1×4", shapeOk);
let bagOk = true;
for (let i = 0; i < 120; i++) {
  const bag = shuffleBag(mulberry32(i + 1));
  if (bag.length !== 7 || new Set(bag).size !== 7) bagOk = false;
}
check("7-bag 每轮 7 种各一个", bagOk);

console.log("\n【棋盘】");
check(
  "宽度 = N×4",
  [5, 6, 7, 8, 9, 10].map(boardWidthFor).join(",") === "20,24,28,32,36,40",
  `5v5=20，10v10=40`
);
check(
  "少于 3 人按 3 人宽度（12 列）",
  boardWidthFor(1) === 12 && boardWidthFor(2) === 12 && boardWidthFor(3) === 12
);
const W = 20;
const H = 20;
let g = createGrid(W, H);
for (let x = 0; x < W; x++) g[idx(W, x, 19)] = 1;
check("任意一整行填满才消", fullRows(g, W, H).join(",") === "19");
g[idx(W, 0, 18)] = 2;
g = clearRows(g, W, H, [19]);
check("消行后上方整体下落", g[idx(W, 0, 19)] === 2 && g[idx(W, 0, 18)] === 0);

g = createGrid(W, H);
for (let x = 0; x < W; x++) g[idx(W, x, 10)] = 1;
g[idx(W, 2, 9)] = 3;
g = clearRows(g, W, H, [10]);
check("不是只消最底行，中间行也会消", g[idx(W, 2, 10)] === 3 && g[idx(W, 2, 9)] === 0);
const scoreTeam = makeTeam(2, 0);
const scoreTrigger = scoreTeam[0];
const scoreGained = applyLineClearScore(scoreTeam, scoreTrigger, 2);
check(
  "消 2 行：全员 +200，触发者再 +100",
  scoreTeam[0].score === 300 && scoreTeam[1].score === 200 && scoreGained === 500,
  `触发者 ${scoreTeam[0].score}，队友 ${scoreTeam[1].score}，团队 +${scoreGained}`
);

const titleTeam = makeTeam(5, 0);
titleTeam[0].triggeredLines = 3;
titleTeam[1].cellsPlaced = 40;
titleTeam[2].assistLines = 4;
titleTeam[3].operations = 30;
const titled = assignTitles(titleTeam);
const titleById = new Map(titled.map((p) => [p.id, p.title]));
check(
  "5v5 一人一个称号",
  new Set(titled.map((p) => p.title)).size === 5,
  titled.map((p) => `${p.name}:${p.titleLabel}`).join(" ")
);
check(
  "称号按统计分配（MVP / 砖块 / 搭档 / 操作 / 关键拼图）",
  titleById.get(titleTeam[0].id) === "mvp" &&
    titleById.get(titleTeam[1].id) === "bricks" &&
    titleById.get(titleTeam[2].id) === "partner" &&
    titleById.get(titleTeam[3].id) === "actions" &&
    titleById.get(titleTeam[4].id) === "cornerstone"
);

const sixTeam = makeTeam(6, 0);
sixTeam[0].triggeredLines = 2;
sixTeam[1].cellsPlaced = 32;
sixTeam[2].assistLines = 3;
sixTeam[3].operations = 20;
const sixTitled = assignTitles(sixTeam);
check(
  "6 人队第四个之后都是关键拼图",
  sixTitled.filter((p) => p.title === "cornerstone").length === 2 &&
    sixTitled.filter((p) => p.title === "mvp").length === 1
);

console.log("\n【准备与昵称】");
const prevMin = process.env.MIN_TEAM_SIZE;
const prevBots = process.env.ENABLE_BOTS;
process.env.MIN_TEAM_SIZE = "1";
process.env.ENABLE_BOTS = "true";
const readyRoom = new GameRoom("verify-ready");
const readyP1 = readyRoom.joinPlayer()!;
const readyP2 = readyRoom.joinPlayer()!;
check("加入后未准备不能开始", readyRoom.snapshot().canStart === false);
readyRoom.setReady(readyP1.playerId, "自定义名");
check("只有部分玩家准备时不能开始", readyRoom.snapshot().canStart === false);
readyRoom.setReady(readyP2.playerId, "超长名字测试");
const readySnap = readyRoom.snapshot();
const readyNames = readySnap.teams.flatMap((t) => t.players.map((p) => p.name));
check(
  "所有人准备后可以开始，昵称最多 4 个字",
  readySnap.canStart &&
    readyNames.includes("自定义名") &&
    readyNames.includes("超长名字"),
  readyNames.join(" / ")
);
const readyTeamNames = readySnap.teams.map((t) => t.name);
check(
  "两队是随机羊年队名且不重复",
  readyTeamNames[0] !== readyTeamNames[1] &&
    readyTeamNames.every((name) => (TEAM_NAME_POOL as readonly string[]).includes(name)),
  readyTeamNames.join(" vs ")
);

const moveSnap = readyRoom.snapshot();
const p1Before = moveSnap.teams.flatMap((t) => t.players).find((p) => p.id === readyP1.playerId)!;
const p2Before = moveSnap.teams.flatMap((t) => t.players).find((p) => p.id === readyP2.playerId)!;
readyRoom.movePlayer(readyP1.playerId, p2Before.team, p2Before.slot);
const movedSnap = readyRoom.snapshot();
const p1After = movedSnap.teams.flatMap((t) => t.players).find((p) => p.id === readyP1.playerId)!;
const p2After = movedSnap.teams.flatMap((t) => t.players).find((p) => p.id === readyP2.playerId)!;
check(
  "拖拽换位后颜色随位置变化、准备重置",
  p1After.team === p2Before.team &&
    p1After.slot === p2Before.slot &&
    p1After.color === ROSTER[p2Before.slot % ROSTER.length].color &&
    !p1After.ready &&
    p2After.team === p1Before.team &&
    p2After.slot === p1Before.slot &&
    !p2After.ready
);
readyRoom.setSeatClosed(0, 9, true);
const closedSnap = readyRoom.snapshot();
readyRoom.setSeatClosed(0, 9, false);
const reopenedSnap = readyRoom.snapshot();
check(
  "空座位可关闭/打开",
  (closedSnap.teams[0].closedSlots ?? []).includes(9) &&
    !(reopenedSnap.teams[0].closedSlots ?? []).includes(9)
);
readyRoom.kickPlayer(readyP1.playerId);
const kickedSnap = readyRoom.snapshot();
check(
  "准备阶段踢人释放座位",
  kickedSnap.teams.flatMap((t) => t.players).every((p) => p.id !== readyP1.playerId) &&
    kickedSnap.teams.flatMap((t) => t.players).length === 1
);
readyRoom.reset();
const resetSnap = readyRoom.snapshot();
check(
  "退回准备后所有玩家重新准备",
  resetSnap.phase === "lobby" &&
    resetSnap.teams.flatMap((t) => t.players).every((p) => !p.ready && p.score === 0)
);

readyRoom.addBot();
const botSnap = readyRoom.snapshot();
const botPlayer = botSnap.teams.flatMap((t) => t.players).find((p) => p.isBot);
check(
  "加机器人：自动 ready、颜色按位置、进人少一队",
  botSnap.botsEnabled === true &&
    botSnap.botCount === 1 &&
    !!botPlayer &&
    botPlayer.ready &&
    botPlayer.color === ROSTER[botPlayer.slot % ROSTER.length].color
);
readyRoom.reset();
const botResetSnap = readyRoom.snapshot();
const botAfterReset = botResetSnap.teams
  .flatMap((t) => t.players)
  .find((p) => p.id === botPlayer?.id);
const humanAfterReset = botResetSnap.teams
  .flatMap((t) => t.players)
  .find((p) => p.id === readyP2.playerId);
check(
  "退回准备后机器人保持 ready，真人重新准备",
  botAfterReset?.ready === true && humanAfterReset?.ready === false
);
readyRoom.kickPlayer(botPlayer!.id);
check(
  "机器人可被踢出",
  readyRoom.snapshot().teams.flatMap((t) => t.players).every((p) => p.id !== botPlayer?.id)
);
if (prevBots === undefined) delete process.env.ENABLE_BOTS;
else process.env.ENABLE_BOTS = prevBots;
if (prevMin === undefined) delete process.env.MIN_TEAM_SIZE;
else process.env.MIN_TEAM_SIZE = prevMin;

const botTeam = makeTeam(1, 0);
botTeam[0].isBot = true;
const botMatch = new TetrisMatch(botTeam, makeTeam(1, 1), { rng: mulberry32(9) });
botMatch.begin();
for (let i = 0; i < 1500; i++) botMatch.tick(16.667);
const botMatchSnap = botMatch.snapshot();
const botPlaying = botMatchSnap.teams[0].players[0];
check(
  "机器人会自动移动/落块",
  botPlaying.cellsPlaced > 0,
  `cells=${botPlaying.cellsPlaced} ops=${botPlaying.operations}`
);

const fiveBots = makeTeam(5, 0);
fiveBots.forEach((p) => {
  p.isBot = true;
});
const fiveMatch = new TetrisMatch(fiveBots, makeTeam(5, 1), { rng: mulberry32(11) });
fiveMatch.begin();
for (let i = 0; i < 18000; i++) fiveMatch.tick(16.667);
const fiveSnap = fiveMatch.snapshot();
check(
  "5v5 统一 AI 会自动落块",
  fiveSnap.teams[0].players.some((p) => p.cellsPlaced > 0),
  `team=${fiveSnap.teams[0].score} lines=${fiveSnap.teams[0].players[0].lines}`
);

console.log("\n【碰撞】");
g = createGrid(W, H);
g[idx(W, 5, 19)] = 1;
check(
  "静态棋盘碰撞",
  collidesGrid(g, W, H, [{ x: 5, y: 19 }]) &&
    !collidesGrid(g, W, H, [{ x: 5, y: 18 }])
);
const occupied = new Set<number>([idx(W, 4, 3)]);
check(
  "别人正在下的方块也会挡路",
  collidesOccupied(g, W, H, [{ x: 4, y: 3 }], occupied) &&
    !collidesOccupied(g, W, H, [{ x: 3, y: 3 }], occupied)
);
check(
  "车道宽度 4、无独立隔离带",
  LANE_WIDTH === 4 && LANE_GAP === 0 && boardWidthFor(5) === 5 * LANE_WIDTH,
  "5 人 4 格车道"
);

console.log("\n【一局流程】");
const m1 = new TetrisMatch(makeTeam(1, 0), makeTeam(1, 1), { rng: mulberry32(3) });
m1.begin();
const team0 = (m1 as any).teams[0] as any;
const player0 = (m1 as any).playerById.get("0-0") as PlayerState;
team0.pieces.delete(player0.id);
const key = player0.nextKey;
const sx = spawnX(key, 0);
for (const c of pieceCells(key, 0, sx, 0)) {
  team0.grid[c.y * m1.width + c.x] = 1;
}
(m1 as any).spawnFor(team0, player0);
check(
  "任意一个人出生格被占满，队伍立即输",
  m1.matchResult?.reason === "topout" && m1.matchResult?.winner === 1,
  `winner=${m1.matchResult?.winner}`
);

const m2 = new TetrisMatch(makeTeam(1, 0), makeTeam(1, 1), { rng: mulberry32(4) });
m2.begin();
(m2 as any).teams[0].score = 120;
(m2 as any).timeLeftMs = 1;
m2.tick(16);
check(
  "5:00 时间到，比分高者胜",
  m2.matchResult?.winner === 0 && m2.matchResult?.reason === "time",
  `120 : 0`
);

const m3 = new TetrisMatch(makeTeam(1, 0), makeTeam(1, 1), { rng: mulberry32(5) });
m3.begin();
(m3 as any).timeLeftMs = 1;
m3.tick(16);
check(
  "5:00 到时间同分直接平局（不加时）",
  m3.matchResult?.reason === "draw" && m3.matchResult?.winner === null,
  `reason=${m3.matchResult?.reason} winner=${m3.matchResult?.winner}`
);

console.log("\n【5v5 / 10v10】");
const m5 = new TetrisMatch(makeTeam(5, 0), makeTeam(5, 1), { rng: mulberry32(6) });
m5.begin();
check(
  "5v5：两队各 5 块同时在场，棋盘 20 宽",
  (m5 as any).teams[0].pieces.size === 5 &&
    (m5 as any).teams[1].pieces.size === 5 &&
    m5.snapshot().boardWidth === 20
);
check(
  "两队颜色名单相同（A队小红 / B队小红）",
  m5.snapshot().teams[0].players[0].name === "小红" &&
    m5.snapshot().teams[1].players[0].name === "小红"
);

const p1 = m5.snapshot().teams[0].players[1];
const piece1 = (m5 as any).teams[0].pieces.get(p1.id);
const beforeX = piece1.x;
m5.setDir(p1.id, -1);
const afterX = piece1.x;
m5.setDir(p1.id, 0);
check("左移可以让方块进入相邻车道方向", afterX === beforeX - 1, `${beforeX} → ${afterX}`);

const p2 = m5.snapshot().teams[0].players[2];
const piece2 = (m5 as any).teams[0].pieces.get(p2.id);
const beforeRot = piece2.rotation;
m5.rotate(p2.id);
m5.tick(16);
check("旋转一次会改变旋转态", piece2.rotation !== beforeRot);

for (let i = 0; i < 120; i++) m5.tick(16.667);
check("5v5 跑 2 秒无异常", !m5.matchResult || m5.matchResult.reason === "topout");

const m10 = new TetrisMatch(makeTeam(10, 0), makeTeam(10, 1), { rng: mulberry32(7) });
m10.begin();
check(
  "10v10：两队各 10 块同时在场，棋盘 40 宽",
  (m10 as any).teams[0].pieces.size === 10 &&
    (m10 as any).teams[1].pieces.size === 10 &&
    m10.snapshot().boardWidth === 40
);
for (let i = 0; i < 120; i++) m10.tick(16.667);
check("10v10 跑 2 秒无异常", !m10.matchResult || m10.matchResult.reason === "topout");

console.log("\n【快照】");
const full = m5.snapshot();
const light = m5.lightSnapshot();
check(
  "大屏快照带棋盘和下落方块",
  Array.isArray(full.teams[0].board) &&
    full.teams[0].board!.length === 20 * 20 &&
    (full.teams[0].active?.length ?? 0) > 0
);
check(
  "手柄快照不带棋盘（省 4G 流量）",
  light.teams[0].board === undefined && light.teams[0].active === undefined
);

console.log(`\n共 ${passed + failed} 项，${failed} 项失败`);
process.exit(failed > 0 ? 1 : 0);
