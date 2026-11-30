/**
 * 用脚本让角色把六个关卡实际走一遍，确认每关有解、少于设计人数时确实无解，
 * 并核对每一种得分（机关、过关、时间奖励、旗杆）和排名。
 *
 *   npm run verify:levels
 *
 * 这里直接调用服务端的物理（stepPlayers）和关卡规则（updateLevel），不经过网络，
 * 所以结果和现场的服务端逐帧一致。改了物理常量、关卡地形或计分规则后都应该重跑一遍。
 */
import { LEVELS } from "../src/shared/levels.js";
import { LEVEL_TIME_TICKS, rankPlayers, timeBonus } from "../src/shared/score.js";
import { stepPlayers } from "../src/server/game/physics.js";
import { awardClear, isLevelCleared, isTimeUp, solidTerrain, updateLevel } from "../src/server/game/rules.js";
import type { LevelState, PlayerInput, PlayerState } from "../src/shared/types.js";
import { PLAYER_H, PLAYER_ROSTER, TICK_RATE } from "../src/shared/types.js";

/* ---------- 世界 ---------- */

type World = { level: LevelState; players: PlayerState[]; tick: number };
type Script = Generator<PlayerInput, void, void>;

const IDLE: PlayerInput = { left: false, right: false, jump: false };
const L: PlayerInput = { left: true, right: false, jump: false };
const R: PlayerInput = { left: false, right: true, jump: false };
const J: PlayerInput = { left: false, right: false, jump: true };
const LJ: PlayerInput = { left: true, right: false, jump: true };
const RJ: PlayerInput = { left: false, right: true, jump: true };

function createWorld(levelIndex: number, playerCount: number): World {
  const level = LEVELS[levelIndex].create();
  const players = Array.from({ length: playerCount }, (_, slot): PlayerState => {
    const spawn = level.spawnPoints[slot];
    const { name, color } = PLAYER_ROSTER[slot];
    return { id: `p${slot}`, name, color, x: spawn.x, y: spawn.y, vx: 0, vy: 0, grounded: false, facing: 1, slot, score: 0 };
  });
  return { level, players, tick: 0 };
}

/** 「走得通」的那几项检查跑完后留下的世界，后面核对得分时接着用。 */
const played = new Map<string, World>();
const scoresOf = (w: World): string => w.players.map((p) => `${p.name} ${p.score}`).join("、");

function step(world: World, inputs: PlayerInput[]): void {
  const map = new Map(world.players.map((p, i) => [p.id, inputs[i] ?? IDLE]));
  stepPlayers(world.players, map, solidTerrain(world.level), (p) => world.level.spawnPoints[p.slot]);
  updateLevel(world.level, world.players);
  world.tick++;
}

/**
 * 每个角色跑一段脚本（脚本跑完后原地不动），直到 done 成立。
 * 超过 maxTicks 还没成立就返回 false。
 */
function run(world: World, scripts: Script[], done: () => boolean, maxTicks = 3600): boolean {
  for (let i = 0; i < maxTicks; i++) {
    if (done()) return true;
    step(
      world,
      scripts.map((s) => {
        const next = s.next();
        return next.done ? IDLE : next.value;
      })
    );
  }
  return done();
}

/* ---------- 脚本积木 ---------- */

const feet = (p: PlayerState): number => p.y + PLAYER_H;
const standingAt = (p: PlayerState, surfaceY: number): boolean =>
  p.grounded && Math.abs(feet(p) - surfaceY) < 0.5;
const still = (p: PlayerState): boolean => p.grounded && Math.abs(p.vx) < 3;

function* hold(input: PlayerInput, ticks: number): Script {
  for (let i = 0; i < ticks; i++) yield input;
}

/** 一直按着 input，直到 cond 成立。 */
function* until(input: PlayerInput, cond: () => boolean, what: string, maxTicks = 900): Script {
  for (let i = 0; i < maxTicks; i++) {
    if (cond()) return;
    yield input;
  }
  throw new Error(`超时：${what}`);
}

const waitFor = (cond: () => boolean, what: string, maxTicks = 3000): Script =>
  until(IDLE, cond, what, maxTicks);

/** 走到 x 并停稳（会提前松手，把滑行的距离算进去）。 */
function* walkTo(p: PlayerState, x: number, tol = 2): Script {
  for (let i = 0; i < 900; i++) {
    if (Math.abs(x - p.x) <= tol && still(p)) return;
    const stopAt = p.x + p.vx * 0.076;
    yield Math.abs(x - stopAt) <= tol ? IDLE : x > stopAt ? R : L;
  }
  throw new Error(`超时：${p.name} 走到 x=${x}（停在 ${p.x.toFixed(1)}）`);
}

/** 按住方向 + 跳跃，直到站上高度为 surfaceY 的台面。 */
const climb = (p: PlayerState, input: PlayerInput, surfaceY: number): Script =>
  until(input, () => standingAt(p, surfaceY), `${p.name} 跳上 y=${surfaceY} 的台面`);

/**
 * 起跳一次，在空中调整方向，尽量落在 x 附近；落地并停稳后结束。
 * x 可以是函数：脚本是提前写好的，目标（比如队友的位置）要到起跳那一刻才知道。
 */
function* jumpOnto(p: PlayerState, target: number | (() => number)): Script {
  const x = typeof target === "function" ? target() : target;
  const steer = (): PlayerInput => {
    const ahead = p.x + p.vx * 0.12;
    return ahead < x - 3 ? R : ahead > x + 3 ? L : IDLE;
  };
  yield { ...steer(), jump: true };
  for (let i = 0; i < 180; i++) {
    if (p.grounded) break;
    yield steer();
  }
  yield* until(IDLE, () => still(p), `${p.name} 落地停稳`);
}

function* seq(...parts: Script[]): Script {
  for (const part of parts) yield* part;
}

/* ---------- 检查项 ---------- */

type Check = { level: string; what: string; ok: boolean; detail: string };
const checks: Check[] = [];

function check(level: string, what: string, body: () => { ok: boolean; detail: string }): void {
  let result: { ok: boolean; detail: string };
  try {
    result = body();
  } catch (err) {
    result = { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
  checks.push({ level, what, ...result });
}

const seconds = (ticks: number): string => `${(ticks / TICK_RATE).toFixed(1)} 秒`;

/** 所有人按住「右 + 跳」冲向终点，直到过关。 */
function rushToGoal(world: World, maxTicks = 1800): boolean {
  const scripts = world.players.map(() => hold(RJ, maxTicks));
  return run(world, scripts, () => isLevelCleared(world.level, world.players), maxTicks);
}

/* ---------- 第 1 关 双子机关 ---------- */

function level1(playerCount: number): { ok: boolean; detail: string } {
  const w = createWorld(0, playerCount);
  const [a, b] = w.players;
  const door = w.level.doors[0];
  const opened = run(
    w,
    [
      seq(climb(a, LJ, 456), until(L, () => a.x < 0.5, "小红顶住左墙")),
      seq(climb(b, RJ, 456), until(R, () => b.x > 389.5, "小蓝顶住大门")),
    ],
    () => door.open
  );
  if (!opened) return { ok: false, detail: "门没有打开" };
  const cleared = rushToGoal(w);
  if (cleared) played.set(`1/${playerCount}`, w);
  return { ok: cleared, detail: cleared ? `用时 ${seconds(w.tick)}` : "没有全员到达终点" };
}

check("1 双子机关", "2 人可以过关", () => level1(2));
check("1 双子机关", "5 人可以过关", () => level1(5));
check("1 双子机关", "1 个人踩不开门", () => {
  const w = createWorld(0, 2);
  const [a] = w.players;
  run(w, [seq(climb(a, LJ, 456), until(L, () => a.x < 0.5, "顶住左墙"), climb(a, RJ, 456), hold(R, 120))], () => false, 900);
  return { ok: !w.level.doors[0].open, detail: "一个人来回跑，门始终关着" };
});

/* ---------- 第 2 关 独木桥 ---------- */

/** 左岸起跳点、三根浮桩、右岸落点：角色左沿应该在的位置。 */
const BRIDGE_STOPS = [185, 320, 460, 600, 745];

/**
 * 守规矩的过桥方式：前面那个落脚点空出来了才起跳，一次只跳一格。
 * 排在后面的人先在左岸等前面的人离开起跳点。
 */
function crossBridge(w: World, p: PlayerState): Script {
  const occupied = (x: number): boolean =>
    w.players.some((q) => q !== p && Math.abs(q.x - x) < 50 && feet(q) <= 392.5);
  const hops: Script[] = [];
  for (let i = 1; i < BRIDGE_STOPS.length; i++) {
    hops.push(waitFor(() => !occupied(BRIDGE_STOPS[i]), `${p.name} 等前面的落脚点空出来`), jumpOnto(p, BRIDGE_STOPS[i]));
  }
  return seq(
    waitFor(() => !w.players.some((q) => q.slot > p.slot && q.x < 400), `${p.name} 排队`),
    walkTo(p, BRIDGE_STOPS[0]),
    ...hops,
    until(R, () => p.x > 919 - (w.players.length - 1 - p.slot) * 41, `${p.name} 往右岸里面走，给后面的人让位`)
  );
}

function level2InTurn(playerCount: number): { ok: boolean; detail: string } {
  const w = createWorld(1, playerCount);
  let fell = false;
  const cleared = run(w, w.players.map((p) => crossBridge(w, p)), () => {
    fell ||= w.players.some((p) => standingAt(p, 520));
    return isLevelCleared(w.level, w.players);
  }, 6000);
  return { ok: cleared && !fell, detail: cleared ? `用时 ${seconds(w.tick)}，没有人掉下去` : "有人没过去" };
}

check("2 独木桥", "2 人一个一个跳可以过关", () => level2InTurn(2));
check("2 独木桥", "5 人一个一个跳可以过关", () => level2InTurn(5));
check("2 独木桥", "掉进沟里能从台阶爬回起点", () => {
  const w = createWorld(1, 2);
  const p = w.players[1];
  let fell = false;
  const back = run(
    w,
    [
      hold(IDLE, 1),
      seq(
        until(R, () => standingAt(p, 520), "走下左岸掉到沟底"),
        until(R, () => p.x > 400, "在浮桩下面往右走"),
        climb(p, LJ, 392),
        until(L, () => p.x < 180, "回到左岸")
      ),
    ],
    () => {
      fell ||= standingAt(p, 520);
      return fell && standingAt(p, 392) && p.x < 180;
    },
    1500
  );
  return { ok: back, detail: back ? `掉下去再爬回来共 ${seconds(w.tick)}` : `卡在 x=${p.x.toFixed(0)} y=${p.y.toFixed(0)}` };
});
check("2 独木桥", "沟底的人跳不上右岸（不能从沟里抄近路）", () => {
  const w = createWorld(1, 2);
  const p = w.players[1];
  run(w, [hold(IDLE, 1), seq(until(R, () => standingAt(p, 520), "掉到沟底"), hold(RJ, 600))], () => false, 900);
  return { ok: !w.level.goal.reachedBy.includes(p.id), detail: `一直按「右 + 跳」，最后停在 x=${p.x.toFixed(0)} 的沟底` };
});
check("2 独木桥", "5 人不排队、各自乱冲：统计 200 局里有多少人掉下去", () => {
  // 每个人随机晚 0–1 秒出发，然后一直按住「右 + 跳」——模拟现场一拥而上
  let seed = 20260126;
  const random = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const rounds = 200;
  let totalFallen = 0;
  let cleanRounds = 0;
  for (let round = 0; round < rounds; round++) {
    const w = createWorld(1, 5);
    const fallen = new Set<string>();
    const scripts = w.players.map(() => seq(hold(IDLE, Math.floor(random() * 60)), hold(RJ, 600)));
    run(w, scripts, () => {
      for (const p of w.players) if (standingAt(p, 520)) fallen.add(p.id);
      return false;
    }, 600);
    totalFallen += fallen.size;
    if (fallen.size === 0) cleanRounds++;
  }
  const average = totalFallen / rounds;
  return {
    ok: average >= 1,
    detail: `平均每局 ${average.toFixed(1)} 人掉进沟里，${cleanRounds}/${rounds} 局无人掉落`,
  };
});

/* ---------- 第 3 关 叠罗汉 ---------- */

/** 在台阶左边叠三层，返回脚本；a 在最下面。 */
function buildTowerOfThree(a: PlayerState, b: PlayerState, c: PlayerState): Script[] {
  return [
    seq(
      until(LJ, () => standingAt(a, 520) && a.x < 285, "小红翻过台阶"),
      until(R, () => a.x > 289.5 && still(a), "小红靠住台阶左侧")
    ),
    seq(
      waitFor(() => a.x > 289.5 && still(a), "等小红就位"),
      climb(b, LJ, 456),
      until(L, () => b.x <= 296, "小蓝走到小红头顶"),
      waitFor(() => standingAt(b, a.y), "小蓝落在小红头上")
    ),
    seq(
      waitFor(() => standingAt(b, a.y) && still(b), "等小蓝就位"),
      climb(c, LJ, 456),
      until(L, () => still(c) && c.x < 340, "小黄走到台阶左沿", 120),
      jumpOnto(c, () => b.x),
      waitFor(() => standingAt(c, b.y), "小黄落在小蓝头上")
    ),
  ];
}

check("3 叠罗汉", "3 人叠三层、运到高台、送一人上去开门并过关", () => {
  const w = createWorld(2, 3);
  const [a, b, c] = w.players;
  const door = w.level.doors[0];
  const built = run(w, buildTowerOfThree(a, b, c), () => standingAt(c, b.y) && standingAt(b, a.y) && still(c));
  if (!built) return { ok: false, detail: "三层没叠起来" };
  const builtAt = w.tick;

  // 只有最下面的人走，把塔运到高台右侧
  const carried = run(w, [until(L, () => a.x < 120.5, "运到高台")], () => a.x < 120.5 && still(a), 600);
  if (!carried || !standingAt(c, b.y) || !standingAt(b, a.y)) return { ok: false, detail: "搬运途中塔散了" };

  const opened = run(w, [hold(IDLE, 1), hold(IDLE, 1), seq(jumpOnto(c, 60), until(L, () => c.x < 0.5, "靠住左墙"))], () => door.open, 600);
  if (!opened) return { ok: false, detail: `最上面的人没踩到 ①（落在 y=${feet(c).toFixed(0)}）` };

  const cleared = rushToGoal(w);
  return {
    ok: cleared,
    detail: cleared ? `叠塔 ${seconds(builtAt)}，全程 ${seconds(w.tick)}` : "门开了但没有全员到终点",
  };
});
check("3 叠罗汉", "2 人在高台下叠两层够不到", () => {
  const w = createWorld(2, 2);
  const [a, b] = w.players;
  run(
    w,
    [
      seq(until(LJ, () => standingAt(a, 520) && a.x < 285, "翻过台阶"), until(L, () => a.x < 120.5, "靠住高台")),
      seq(
        waitFor(() => a.x < 120.5 && still(a), "等小红"),
        until(LJ, () => standingAt(b, 520) && b.x < 285, "翻过台阶"),
        walkTo(b, 190),
        jumpOnto(b, 120)
      ),
    ],
    () => standingAt(b, a.y) && still(b)
  );
  if (!standingAt(b, a.y)) return { ok: false, detail: "两层没叠起来，检查脚本" };
  let best = feet(b);
  run(w, [hold(IDLE, 200), hold(LJ, 200)], () => {
    best = Math.min(best, feet(b));
    return false;
  }, 200);
  const reach = 520 - best;
  return { ok: !w.level.doors[0].open && reach < 160, detail: `最高跳到离地 ${reach.toFixed(0)}px，高台 160px` };
});
check("3 叠罗汉", "2 人站在台阶上叠起来往高台跳，够不着", () => {
  const w = createWorld(2, 2);
  const [a, b] = w.players;
  run(
    w,
    [
      seq(climb(a, LJ, 456), until(L, () => a.x <= 334, "走到台阶左沿")),
      seq(waitFor(() => standingAt(a, 456) && still(a) && a.x < 340, "等小红"), climb(b, LJ, 456), jumpOnto(b, 330)),
    ],
    () => standingAt(b, a.y) && still(b) && standingAt(a, 456)
  );
  if (!standingAt(b, a.y)) return { ok: false, detail: "两层没叠起来，检查脚本" };
  const startX = b.x;
  let farthest = b.x;
  run(w, [hold(IDLE, 60), hold(LJ, 60)], () => {
    if (feet(b) <= 360) farthest = Math.min(farthest, b.x);
    return false;
  }, 60);
  // 要落在高台上，身体左沿得越过高台右沿 x=120
  return {
    ok: !w.level.doors[0].open && farthest > 120,
    detail: `从 x=${startX.toFixed(0)} 起跳，脚还高于台面时最远飞到 x=${farthest.toFixed(0)}，高台右沿在 x=120`,
  };
});

/* ---------- 第 4 关 守门人 ---------- */

/**
 * 三个守门人就位：a 靠左墙垫脚，b 踩着 a 按住 ①，c 站上踏板台踩住 ②。
 * 出生点在踏板台右边，所以 a、b 先翻过踏板台，c 等他们过去了再上台。
 */
function manTheGate(a: PlayerState, b: PlayerState, c: PlayerState): Script[] {
  const overPedestal = (p: PlayerState): Script =>
    until(LJ, () => standingAt(p, 520) && p.x < 105, `${p.name} 翻过踏板台`);
  return [
    seq(overPedestal(a), until(L, () => a.x < 0.5 && still(a), "小红靠住左墙")),
    seq(
      waitFor(() => a.x < 105, "等小红先过"),
      overPedestal(b),
      waitFor(() => a.x < 0.5 && still(a), "等小红就位"),
      walkTo(b, 62),
      jumpOnto(b, 0),
      waitFor(() => standingAt(b, a.y), "小蓝站在小红头上")
    ),
    seq(waitFor(() => b.x < 105, "等小蓝先过"), climb(c, LJ, 456), waitFor(() => still(c), "小黄在踏板台上停稳")),
  ];
}

check("4 守门人", "4 人：两人叠着按 ①、一人踩 ②、一人过门锁 ③，然后全员过关", () => {
  const w = createWorld(3, 4);
  const [a, b, c, d] = w.players;
  const door = w.level.doors[0];
  const [sw1, sw2] = w.level.switches;

  const opened = run(w, manTheGate(a, b, c), () => door.open && still(b) && still(c));
  if (!opened) return { ok: false, detail: `门没开：① ${sw1.pressed} ② ${sw2.pressed}` };
  const openedAt = w.tick;

  // 上面的人一跳起来，门就应该关上；落回去又打开
  let closedInAir = false;
  run(w, [hold(IDLE, 1), seq(hold(J, 1), hold(IDLE, 60))], () => {
    if (!b.grounded && !door.open) closedInAir = true;
    return false;
  }, 60);
  if (!closedInAir || !door.open) return { ok: false, detail: "松开 ① 后门没有关上（或落回去没重新打开）" };

  const locked = run(w, [hold(IDLE, 1), hold(IDLE, 1), hold(IDLE, 1), hold(RJ, 900)], () => door.locked === true, 900);
  if (!locked) return { ok: false, detail: `第四个人没踩到 ③（停在 x=${d.x.toFixed(0)}）` };
  const lockedAt = w.tick;

  const cleared = rushToGoal(w);
  if (cleared) played.set("4", w);
  return {
    ok: cleared,
    detail: cleared
      ? `开门 ${seconds(openedAt)}，锁门 ${seconds(lockedAt)}，全程 ${seconds(w.tick)}`
      : "锁门后没有全员到终点",
  };
});
check("4 守门人", "一个人在按钮下面跳，按不到 ①", () => {
  const w = createWorld(3, 2);
  const [a] = w.players;
  let pressed = false;
  run(w, [seq(until(LJ, () => a.x < 0.5, "跑到左墙"), hold(LJ, 240))], () => {
    pressed ||= w.level.switches[0].pressed;
    return false;
  }, 600);
  return { ok: !pressed, detail: "靠着墙连跳 4 秒，按钮没有亮过" };
});
check("4 守门人", "站在踏板台左沿的人碰不到按钮", () => {
  const w = createWorld(3, 2);
  const [a] = w.players;
  let pressed = false;
  run(w, [seq(climb(a, LJ, 456), walkTo(a, 113), hold(IDLE, 60))], () => {
    pressed ||= w.level.switches[0].pressed;
    return false;
  }, 400);
  return { ok: !pressed && standingAt(a, 456), detail: `悬在台沿 x=${a.x.toFixed(0)}，按钮没有亮` };
});
check("4 守门人", "3 人开得了门，但没人能过去", () => {
  const w = createWorld(3, 3);
  const [a, b, c] = w.players;
  const door = w.level.doors[0];
  const opened = run(w, manTheGate(a, b, c), () => door.open && still(b) && still(c));
  if (!opened) return { ok: false, detail: "门没开，检查脚本" };
  // 三个人轮流冲门，另外两人回到岗位：谁离开门都会立刻关上
  let passed = false;
  for (const runner of [c, b, a]) {
    const scripts = w.players.map((p) => (p === runner ? hold(RJ, 300) : hold(IDLE, 300)));
    run(w, scripts, () => {
      passed ||= w.players.some((p) => p.x > 600);
      return false;
    }, 300);
  }
  return { ok: !passed && !door.locked, detail: "任何一人离开岗位，门都在他赶到之前关上" };
});

/* ---------- 第 5 关 四方机关 ---------- */

check("5 四方机关", "4 人两两搭档同时踩住四块踏板并过关", () => {
  const w = createWorld(4, 4);
  const [a, b, c, d] = w.players;
  const door = w.level.doors[0];
  const opened = run(
    w,
    [
      // 左边一组：小红垫脚（踩 ②），小蓝上高台（踩 ①）
      seq(climb(a, LJ, 456), until(L, () => a.x < 100.5 && still(a), "小红靠住高台")),
      seq(
        waitFor(() => a.x < 100.5 && still(a), "等小红"),
        climb(b, LJ, 456),
        walkTo(b, 155),
        jumpOnto(b, 100),
        jumpOnto(b, 40),
        until(L, () => b.x < 0.5, "小蓝靠住左墙")
      ),
      // 右边一组：小黄垫脚（踩 ④），小绿上悬空高台（踩 ③）
      seq(climb(c, RJ, 456), until(R, () => c.x > 609.5 && still(c), "小黄靠住大门")),
      seq(
        waitFor(() => c.x > 609.5 && still(c), "等小黄"),
        climb(d, RJ, 456),
        walkTo(d, 560),
        jumpOnto(d, 610),
        jumpOnto(d, 490)
      ),
    ],
    () => door.open
  );
  if (!opened) {
    const state = w.level.switches.map((s, i) => `${i + 1}:${s.pressed ? "✓" : "✗"}`).join(" ");
    return { ok: false, detail: `门没开（${state}）；小蓝 y=${feet(b).toFixed(0)}，小绿 x=${d.x.toFixed(0)} y=${feet(d).toFixed(0)}` };
  }
  const openedAt = w.tick;
  const cleared = rushToGoal(w);
  if (cleared) played.set("5", w);
  return { ok: cleared, detail: cleared ? `开门 ${seconds(openedAt)}，全程 ${seconds(w.tick)}` : "门开了但没有全员到终点" };
});
check("5 四方机关", "不踩队友，从踏板台上跳不上高处的踏板", () => {
  const w = createWorld(4, 2);
  const [a, b] = w.players;
  let pressedHigh = false;
  const watch = (): boolean => {
    pressedHigh ||= w.level.switches[0].pressed || w.level.switches[2].pressed;
    return false;
  };
  run(w, [seq(climb(a, LJ, 456), hold(LJ, 300)), seq(climb(b, RJ, 456), hold(LJ, 150), hold(RJ, 150))], watch, 600);
  return { ok: !pressedHigh, detail: "两个人各自连跳 5 秒，① ③ 都没亮过" };
});

/* ---------- 第 6 关 登顶旗杆 ---------- */

/** 在台阶右边叠 n 层（2–5），最下面的人走到旗杆。 */
function level6(layers: number): { ok: boolean; detail: string } {
  const w = createWorld(5, layers);
  const ps = w.players;
  const base = ps[0];
  const flag = w.level.goal.flag!;
  const onTopOf = (i: number): boolean => standingAt(ps[i], ps[i - 1].y) && still(ps[i]);
  /** 走上最高的台阶，停在它的右沿附近。 */
  const toTopStep = (p: PlayerState): Script => seq(climb(p, RJ, 392), walkTo(p, 376));

  const scripts: Script[] = [
    seq(
      until(RJ, () => standingAt(base, 520) && base.x > 490, "小红翻过台阶"),
      until(L, () => base.x < 484.5 && still(base), "小红靠住台阶右侧")
    ),
  ];
  if (layers >= 2) {
    scripts.push(
      seq(
        waitFor(() => base.x < 484.5 && still(base) && standingAt(base, 520), "等小红"),
        toTopStep(ps[1]),
        // 从矮台阶（64）走到小红头顶（48）正上方，落下 16px
        walkTo(ps[1], 484, 3),
        waitFor(() => onTopOf(1), "第 2 层站稳")
      )
    );
  }
  // 第 3–5 层都从最高的台阶（128）起跳：第 3 层往下落 32px，第 4 层升 16px，第 5 层升 64px
  for (let i = 2; i < layers; i++) {
    scripts.push(
      seq(
        waitFor(() => onTopOf(i - 1), `等第 ${i} 层`),
        toTopStep(ps[i]),
        jumpOnto(ps[i], () => ps[i - 1].x),
        waitFor(() => onTopOf(i), `第 ${i + 1} 层站稳`)
      )
    );
  }

  const stacked = (): boolean => ps.every((_, i) => i === 0 || onTopOf(i));
  const where = (): string => ps.map((p) => `${p.name}(x=${p.x.toFixed(0)}，脚离地 ${(520 - feet(p)).toFixed(0)})`).join(" ");
  try {
    if (!run(w, scripts, stacked, 6000)) return { ok: false, detail: `没叠起来：${where()}` };
  } catch (err) {
    return { ok: false, detail: `${err instanceof Error ? err.message : err}：${where()}` };
  }
  const builtAt = w.tick;

  const cleared = run(w, [hold(R, 600)], () => isLevelCleared(w.level, ps), 600);
  const ok = cleared && flag.layers === layers;
  if (ok) played.set(`6/${layers}`, w);
  return {
    ok,
    detail: `叠塔 ${seconds(builtAt)}，搬运 ${seconds(w.tick - builtAt)}，旗子 ${flag.layers} 层 = ${flag.score} 分`,
  };
}

for (const layers of [2, 3, 4, 5]) {
  check("6 登顶旗杆", `${layers} 人叠 ${layers} 层走过旗杆`, () => level6(layers));
}
check("6 登顶旗杆", "5 人各自冲过旗杆不算完成，时间到才结束", () => {
  const w = createWorld(5, 5);
  const flag = w.level.goal.flag!;
  // 前 10 秒一拥而上，然后原地不动等时间走完
  const endedEarly = run(w, w.players.map(() => hold(RJ, 600)), () => isLevelCleared(w.level, w.players), 600);
  const allPassed = w.players.every((p) => p.x > 720);
  const early = `冲过去之后旗子 ${flag.layers} 层 = 每人 ${flag.score} 分`;
  if (endedEarly || !allPassed) return { ok: false, detail: `${early}，但关卡在 ${seconds(w.tick)} 就结束了` };
  const ended = run(w, [], () => isTimeUp(w.level), LEVEL_TIME_TICKS);
  const neverCleared = !isLevelCleared(w.level, w.players);
  played.set("6/rush", w);
  return {
    ok: ended && neverCleared && w.tick === LEVEL_TIME_TICKS,
    detail: `${early}，${seconds(w.tick)} 时间到才结束，始终不算完成挑战`,
  };
});
/**
 * 三个人跑到旗杆右边的平地上：a 站在 ax，b 跳到 a 头上、落点比 a 偏右 offset，c 在左边等着。
 * ax = 920 时 a 顶着右墙，b 落下后也往右顶住墙，两层严格对齐。
 */
function twoOnFlatGround(ax: number, offset: number): { w: World; ok: boolean } {
  const w = createWorld(5, 3);
  const [a, b, c] = w.players;
  const arrive = (p: PlayerState, x: number): Script =>
    seq(until(RJ, () => p.x > 560 && standingAt(p, 520), `${p.name} 翻过台阶`), walkTo(p, x));
  const inPlace = (): boolean => Math.abs(a.x - ax) < 3 && still(a);
  const ok = run(
    w,
    [
      ax >= 920 ? until(RJ, () => a.x > 919.5 && still(a), "小红顶住右墙") : arrive(a, ax),
      seq(
        waitFor(inPlace, "等小红"),
        arrive(b, ax - 65),
        jumpOnto(b, () => a.x + offset),
        ax >= 920 ? until(R, () => b.x > 919.5 && still(b), "小蓝顶住右墙") : hold(IDLE, 1)
      ),
      seq(waitFor(() => b.x > 700, "等小蓝先过"), arrive(c, ax - 140)),
    ],
    () => standingAt(b, a.y) && still(b) && still(c) && c.x > ax - 150 && (ax < 920 || b.x > 919.5)
  );
  return { w, ok };
}

check("6 登顶旗杆", "平地上两层严格对齐（都顶着墙）时，第三个人怎么跳都上不去", () => {
  const { w, ok } = twoOnFlatGround(920, 0);
  if (!ok) return { ok: false, detail: "两层没叠起来，检查脚本" };
  const [, b, c] = w.players;
  let third = false;
  run(w, [hold(IDLE, 1), hold(IDLE, 1), hold(RJ, 300)], () => {
    third ||= standingAt(c, b.y);
    return false;
  }, 300);
  const flag = w.level.goal.flag!;
  return { ok: !third && flag.layers === 2, detail: `连跳 5 秒没上去，旗子 ${flag.layers} 层 = ${flag.score} 分` };
});
check("6 登顶旗杆", "平地上错开站成「人梯」就能上第三层", () => {
  // 第二层比第一层偏右 26px，第一层的头顶左边露出一截当台阶
  const { w, ok } = twoOnFlatGround(840, 26);
  if (!ok) return { ok: false, detail: "两层没叠起来，检查脚本" };
  const [a, b, c] = w.players;
  const exposed = b.x - a.x;
  run(
    w,
    [hold(IDLE, 1), hold(IDLE, 1), seq(walkTo(c, a.x - 70), jumpOnto(c, a.x - 40 + exposed / 2), jumpOnto(c, () => b.x))],
    () => standingAt(c, b.y) && still(c),
    600
  );
  const flag = w.level.goal.flag!;
  return {
    ok: standingAt(c, b.y) && flag.layers === 3,
    detail: `第二层偏出 ${exposed.toFixed(0)}px，第三个人先踩第一层露出的头顶再跳上去，旗子 ${flag.layers} 层 = ${flag.score} 分`,
  };
});
check("6 登顶旗杆", "从最高的台阶起跳，落不到旗杆下面队友的头上", () => {
  // 要在旗杆下叠出第三层，脚得在离地 96px 以上时飞到 x > 720（身体才碰得到 x=760 的旗杆）
  const w = createWorld(5, 2);
  const [a] = w.players;
  run(w, [seq(climb(a, RJ, 392), walkTo(a, 250, 4), until(R, () => a.x > 370, "助跑到台阶右沿"))], () => a.x > 370, 900);
  let farthest = a.x;
  run(w, [hold(RJ, 90)], () => {
    if (520 - feet(a) >= 96) farthest = Math.max(farthest, a.x);
    return false;
  }, 90);
  return { ok: farthest < 720, detail: `助跑起跳，脚还在 96px 以上时最远飞到 x=${farthest.toFixed(0)}，要到 x=720 才够` };
});

/* ---------- 计分 ---------- */

const hasScores = (w: World, expected: number[]): boolean => w.players.every((p, i) => p.score === expected[i]);

/** 结算过关奖励，并确认每个人正好多了「100 + 时间奖励」。 */
function settle(w: World): { ok: boolean; text: string } {
  const before = w.players.map((p) => p.score);
  const secondsLeft = w.level.ticksLeft / TICK_RATE;
  const bonus = awardClear(w.level, w.players);
  const ok =
    w.level.ticksLeft === LEVEL_TIME_TICKS - w.tick &&
    bonus.clear === 100 &&
    bonus.time === Math.floor(secondsLeft / 3) &&
    w.players.every((p, i) => p.score === before[i] + 100 + bonus.time);
  return { ok, text: `剩余 ${secondsLeft.toFixed(1)} 秒，每人 +100 +${bonus.time}` };
}

check("计分", "时间奖励：剩余时间每 3 秒 1 分，零头不算，满 5 分钟是 100 分", () => {
  const cases: Array<[seconds: number, points: number]> = [[300, 100], [299, 99], [150, 50], [3, 1], [2.9, 0], [0, 0]];
  const got = cases.map(([s]) => timeBonus(Math.round(s * TICK_RATE)));
  return {
    ok: LEVEL_TIME_TICKS === 300 * TICK_RATE && cases.every(([, points], i) => got[i] === points),
    detail: cases.map(([s], i) => `剩 ${s} 秒 → ${got[i]}`).join("，"),
  };
});
check("计分", "第 1 关：踩着 ① ② 开门的两个人各 +10，过关后全员 +100 和时间奖励", () => {
  const w = played.get("1/5");
  if (!w) return { ok: false, detail: "第 1 关没走通，无法核对" };
  const afterDoor = hasScores(w, [10, 10, 0, 0, 0]);
  const settled = settle(w);
  return { ok: afterDoor && settled.ok, detail: `${settled.text}；最后 ${scoresOf(w)}` };
});
check("计分", "来回踩刷不了分：门没开不给分，开门后再踩也不再给", () => {
  const w = createWorld(0, 2);
  const [a, b] = w.players;
  const [sw1] = w.level.switches;
  const door = w.level.doors[0];

  // 小红一个人在 ① 上连跳：踏板亮了又灭，但门没开，不该有分
  let presses = 0;
  let wasPressed = false;
  run(w, [seq(climb(a, LJ, 456), until(L, () => a.x < 0.5, "顶住左墙"), hold(J, 240))], () => {
    if (sw1.pressed && !wasPressed) presses++;
    wasPressed = sw1.pressed;
    return false;
  }, 400);
  const alone = a.score;

  const opened = run(w, [hold(IDLE, 1), seq(climb(b, RJ, 456), until(R, () => b.x > 389.5, "顶住大门"))], () => door.open, 600);
  if (!opened) return { ok: false, detail: "门没有打开，检查脚本" };
  const atOpen = [a.score, b.score];

  // 门开了以后两个人继续在踏板上跳
  run(w, [hold(J, 240), hold(J, 240)], () => false, 240);
  return {
    ok: presses >= 3 && alone === 0 && atOpen[0] === 10 && atOpen[1] === 10 && hasScores(w, [10, 10]),
    detail: `小红独自把 ① 踩亮 ${presses} 次得 ${alone} 分；开门时两人各 +10；之后再跳 4 秒仍是 ${scoresOf(w)}`,
  };
});
check("计分", "两个人挤在同一块踏板上，只有先踩上去的那位得分", () => {
  const w = createWorld(0, 3);
  const [a, b, c] = w.players;
  const [sw1] = w.level.switches;
  const door = w.level.doors[0];
  const bothOnPlate = (): boolean => a.x < 0.5 && c.x < 40.5 && standingAt(c, 456) && still(c);
  const opened = run(
    w,
    [
      seq(climb(a, LJ, 456), until(L, () => a.x < 0.5, "小红顶住左墙")),
      // 小蓝先让到右边，等小黄也站上 ① 之后再去踩 ②
      seq(walkTo(b, 290), waitFor(bothOnPlate, "等小黄也站上 ①"), climb(b, RJ, 456), until(R, () => b.x > 389.5, "小蓝顶住大门")),
      seq(waitFor(() => a.x < 0.5, "等小红先上"), climb(c, LJ, 456), until(L, () => c.x < 40.5, "小黄挨着小红")),
    ],
    () => door.open
  );
  if (!opened) return { ok: false, detail: `门没有打开，检查脚本（小黄 x=${c.x.toFixed(0)}）` };
  return {
    ok: sw1.heldBy === a.id && hasScores(w, [10, 10, 0]),
    detail: `小红、小黄都站在 ① 上，开门时 ${scoresOf(w)}`,
  };
});
check("计分", "第 4 关：按 ①、踩 ②、锁 ③ 的三个人各 +10，垫脚的人和反复开关门都不加分", () => {
  const w = played.get("4");
  if (!w) return { ok: false, detail: "第 4 关没走通，无法核对" };
  // 走通的那一遍里，门被故意松开又重新撑开过一次
  const afterDoor = hasScores(w, [0, 10, 10, 10]);
  const mechanisms = scoresOf(w);
  const settled = settle(w);
  return { ok: afterDoor && settled.ok, detail: `机关分 ${mechanisms}；${settled.text}` };
});
check("计分", "第 5 关：同时踩住四块踏板的四个人各 +10", () => {
  const w = played.get("5");
  if (!w) return { ok: false, detail: "第 5 关没走通，无法核对" };
  const afterDoor = hasScores(w, [10, 10, 10, 10]);
  const mechanisms = scoresOf(w);
  const settled = settle(w);
  return { ok: afterDoor && settled.ok, detail: `机关分 ${mechanisms}；${settled.text}` };
});
check("计分", "第 6 关：旗子升到顶，每人拿到旗杆分，再加过关和时间奖励", () => {
  const w = played.get("6/5");
  if (!w) return { ok: false, detail: "第 6 关五层没走通，无法核对" };
  const flagOnly = hasScores(w, [5000, 5000, 5000, 5000, 5000]);
  const settled = settle(w);
  return { ok: flagOnly && settled.ok, detail: `旗杆每人 5000；${settled.text}；最后每人 ${w.players[0].score}` };
});
check("计分", "第 6 关：没升到顶就超时，只有旗杆分，没有过关奖励", () => {
  const w = played.get("6/rush");
  if (!w) return { ok: false, detail: "「各自冲过旗杆」那一项没跑完，无法核对" };
  return {
    ok: isTimeUp(w.level) && !isLevelCleared(w.level, w.players) && hasScores(w, [100, 100, 100, 100, 100]) && timeBonus(w.level.ticksLeft) === 0,
    detail: `时间到，${scoresOf(w)}`,
  };
});
check("计分", "超时：5 分钟没完成，关卡结束，谁都不加分", () => {
  const w = createWorld(2, 2);
  const ended = run(w, [], () => isTimeUp(w.level), LEVEL_TIME_TICKS);
  return {
    ok: ended && w.tick === LEVEL_TIME_TICKS && !isLevelCleared(w.level, w.players) && hasScores(w, [0, 0]),
    detail: `第 3 关两个人原地不动，${seconds(w.tick)} 时间到，${scoresOf(w)}`,
  };
});
check("计分", "排名：按得分从高到低，同分并列，并列之后的名次顺延", () => {
  const w = createWorld(0, 5);
  [120, 310, 120, 10, 310].forEach((score, i) => (w.players[i].score = score));
  const ranking = rankPlayers(w.players);
  const got = ranking.map((r) => `${r.rank}.${r.name}(${r.score})`).join(" ");
  const want = "1.小蓝(310) 1.小白(310) 3.小红(120) 3.小黄(120) 5.小绿(10)";
  return { ok: got === want, detail: got };
});

/* ---------- 输出 ---------- */

let failed = 0;
let lastLevel = "";
for (const c of checks) {
  if (c.level !== lastLevel) {
    console.log(`\n【${c.level}】`);
    lastLevel = c.level;
  }
  console.log(`  ${c.ok ? "通过" : "失败"}  ${c.what} —— ${c.detail}`);
  if (!c.ok) failed++;
}
console.log(`\n共 ${checks.length} 项，${failed} 项失败`);
process.exit(failed > 0 ? 1 : 0);
