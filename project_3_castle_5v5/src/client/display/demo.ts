import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  CASTLE_CELLS,
  CASTLE_TARGET_CELLS,
  REGION,
  castleRegionAt,
  isCastleCell,
  spawnColumnFor,
} from "../../shared/castle.js";
import { brickCells } from "../../shared/bricks.js";
import type {
  ActivePieceState,
  BrickKey,
  GameSnapshot,
  PlayerState,
  TeamId,
  TeamState,
} from "../../shared/types.js";
import { ROSTER, TEAMS } from "../../shared/types.js";

/**
 * 大屏视觉调试用：`/display/?demo=1` 不连服务器，直接画一局半成品城堡。
 * 只用于设计评审 / 截图，不参与正式游戏。
 */
export function createDemoSnapshot(): GameSnapshot {
  const rng = mulberry32(20261130);
  const playersA = makePlayers(0);
  const playersB = makePlayers(1);
  const boardA = buildBoard(playersA, 14, 0.16, rng);
  const boardB = buildBoard(playersB, 17, 0.07, rng);

  const teamA = makeTeam(0, playersA, boardA);
  const teamB = makeTeam(1, playersB, boardB);
  teamA.active = makeActive(teamA, boardA, 0, rng);
  teamB.active = makeActive(teamB, boardB, 1, rng);

  return {
    phase: "playing",
    roomId: "castle2026",
    tick: 300,
    countdown: 0,
    teamSize: 5,
    boardWidth: BOARD_WIDTH,
    boardHeight: BOARD_HEIGHT,
    minTeamSize: 5,
    maxTeamSize: 5,
    timeLeftMs: 96_000,
    overtime: false,
    teams: [teamA, teamB],
    message: "开始建造！看大屏瞄准，按「落下」直接放置；落在蓝图外会变成废料",
    detail: "演示画面：一局建到一半的城堡",
    result: null,
    events: [
      {
        id: 1,
        team: 0,
        playerId: playersA[1].id,
        playerName: playersA[1].name,
        color: playersA[1].color,
        kind: "perfect",
        text: `${playersA[1].name} · 完美砖块`,
        at: 282,
      },
      {
        id: 2,
        team: 0,
        kind: "milestone",
        text: "A队 · 城堡完成 75%",
        at: 268,
      },
      {
        id: 3,
        team: 1,
        playerId: playersB[2].id,
        playerName: playersB[2].name,
        color: playersB[2].color,
        kind: "perfect",
        text: `${playersB[2].name} · 完美砖块`,
        at: 276,
      },
    ],
    elapsedMs: 54_000,
    canStart: false,
  };
}

function makePlayers(team: TeamId): PlayerState[] {
  return Array.from({ length: 5 }, (_, slot) => {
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

function buildBoard(
  players: PlayerState[],
  lowerFrom: number,
  upperChance: number,
  rng: () => number
): number[] {
  const board = new Array(BOARD_WIDTH * BOARD_HEIGHT).fill(0);

  for (const cell of CASTLE_CELLS) {
    const region = castleRegionAt(cell.x, cell.y);
    const guaranteed = cell.y >= lowerFrom;
    const fill = guaranteed ? rng() > 0.06 : rng() < upperChance;
    if (!fill) continue;

    const playerIndex = (cell.x * 3 + cell.y * 5 + (cell.y % 3)) % players.length;
    const player = players[playerIndex];
    board[cell.y * BOARD_WIDTH + cell.x] = player.colorIndex + 1;
    player.correctCells += 1;
    player.bricks += 1;
    if (region === REGION.ROOF || region === REGION.GOLD) player.roofCells += 1;
    if (rng() < 0.38) player.perfectBricks += 1;
  }

  // 一点废料：让画面看起来像真实对局，而不是干净的预览
  const wasteSpots: { x: number; y: number }[] = [];
  for (let y = 19; y <= 25; y++) {
    wasteSpots.push({ x: 0, y }, { x: 22, y });
  }
  wasteSpots.push({ x: 4, y: 15 }, { x: 18, y: 14 }, { x: 8, y: 16 }, { x: 14, y: 17 });
  for (const spot of wasteSpots) {
    if (isCastleCell(spot.x, spot.y)) continue;
    const index = spot.y * BOARD_WIDTH + spot.x;
    if (board[index]) continue;
    const player = players[Math.floor(rng() * players.length)];
    board[index] = player.colorIndex + 1;
    player.wasteCells += 1;
    player.bricks += 1;
  }

  for (const player of players) player.operations = 8 + Math.floor(rng() * 34);
  return board;
}

function makeTeam(id: TeamId, players: PlayerState[], board: number[]): TeamState {
  const correctCells = players.reduce((sum, p) => sum + p.correctCells, 0);
  const wasteCells = players.reduce((sum, p) => sum + p.wasteCells, 0);
  return {
    id,
    name: TEAMS[id].name,
    color: TEAMS[id].color,
    size: 5,
    players,
    correctCells,
    wasteCells,
    targetCells: CASTLE_TARGET_CELLS,
    coverage: Math.round((correctCells / CASTLE_TARGET_CELLS) * 1000) / 10,
    complete: false,
    board,
    active: [],
  };
}

function makeActive(
  team: TeamState,
  board: number[],
  teamIndex: TeamId,
  rng: () => number
): ActivePieceState[] {
  const keys: BrickKey[] = ["corner", "bar", "square", "diagonal"];
  const slots = teamIndex === 0 ? [0, 2, 4] : [1, 3];
  const active: ActivePieceState[] = [];

  slots.forEach((slot, index) => {
    const player = team.players[slot];
    const key = keys[(index + (teamIndex === 0 ? 0 : 2)) % keys.length];
    const rotation = key === "bar" ? 1 : 0;
    const x = spawnColumnFor(slot, 5) - 1;
    const y = 3 + ((index * 2) % 4);
    const cells = brickCells(key, rotation, x, y);
    const ghost = dropGhost(board, cells);
    active.push({
      playerId: player.id,
      team: team.id,
      colorIndex: player.colorIndex,
      cells,
      ghost,
    });
    player.nextKey = keys[(index + 1 + Math.floor(rng() * 2)) % keys.length];
  });

  return active;
}

function dropGhost(board: number[], cells: { x: number; y: number }[]): { x: number; y: number }[] {
  let dy = 0;
  while (true) {
    const next = cells.map((c) => ({ x: c.x, y: c.y + dy + 1 }));
    if (next.some((c) => c.x < 0 || c.x >= BOARD_WIDTH || c.y >= BOARD_HEIGHT)) break;
    if (next.some((c) => board[c.y * BOARD_WIDTH + c.x] !== 0)) break;
    dy += 1;
  }
  return cells.map((c) => ({ x: c.x, y: c.y + dy }));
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
