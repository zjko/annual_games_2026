import type { LevelState, SwitchState } from "./types.js";
import { LEVEL_TIME_TICKS } from "./score.js";
import { SWITCH_LABELS } from "./types.js";

/**
 * 六个单屏关卡，按顺序闯关。每关只教一件事，后面的关卡复用前面学到的动作：
 *
 *   1 双子机关  两人各踩一块踏板开门                （踏板 + 门）
 *   2 独木桥    一个一个跳过只站得下一人的浮桩        （互相挡路，要排队）
 *   3 叠罗汉    叠三层，把一个人送上高台开门          （叠人 + 被带着走）
 *   4 守门人    两人叠起来按高处按钮、一人踩踏板，
 *               其他人过门后把门锁住                （必须一直按着的门）
 *   5 四方机关  四块踏板同时踩住，两块要踩着队友上去   （两组搭档同时到位）
 *   6 登顶旗杆  限时叠罗汉走过旗杆，叠得越高分越高    （五人叠塔 + 搬运）
 *
 * 地形尺寸的依据见 docs/设计文档.md 第 3 节；每关的解法都由 scripts/verify-levels.ts 实际走过一遍。
 * 每关限时 5 分钟，计分规则见 src/shared/score.ts。
 */

export type LevelDef = {
  create: () => LevelState;
  /** 少于这个人数时这一关无解（大屏会提示主持人跳过）。 */
  minPlayers: number;
  /** 大屏侧栏「本关玩法」。 */
  tips: string[];
  /** 大屏底部的一句话提示：始终告诉玩家「现在该做什么」。 */
  objective: (level: LevelState, playerCount: number) => string;
};

const GROUND = { x: 0, y: 520, w: 960, h: 80 };

function plate(id: string, x: number, y: number, w: number): SwitchState {
  return { id, pressed: false, rect: { x, y, w, h: 32 } };
}

const label = (i: number): string => SWITCH_LABELS[i] ?? String(i + 1);

/** 已踩住 / 还没踩住的踏板编号。 */
function switchLabels(level: LevelState, pressed: boolean): string {
  return level.switches.flatMap((s, i) => (s.pressed === pressed ? [label(i)] : [])).join(" ");
}

function toGoal(level: LevelState, playerCount: number): string {
  return `全员走进金色终点区（${level.goal.reachedBy.length}/${playerCount}）`;
}

/* ------------------------------------------------------------------ */
/* 第 1 关 双子机关                                                     */
/* ------------------------------------------------------------------ */

const level1: LevelDef = {
  minPlayers: 2,
  tips: [
    "橙色踏板 ① ②：两人各踩住一块，门上同编号的灯变绿",
    "两盏灯同时亮起，大门打开（打开后不会再关）",
    "全员登上台阶、走进金色终点区即过关",
    "角色互相挡路，但可以跳到队友头上",
  ],
  // 两块踏板都在大门左侧，相距远大于一个角色的宽度，单人无法同时踩住。
  create: () => ({
    id: "twin-switch",
    name: "双子机关",
    platforms: [
      GROUND,
      // 大门左侧的两座踏板台
      { x: 0, y: 456, w: 100, h: 64 },
      { x: 330, y: 456, w: 100, h: 64 },
      // 大门右侧通往终点的三级台阶
      { x: 580, y: 456, w: 90, h: 64 },
      { x: 670, y: 392, w: 90, h: 128 },
      { x: 760, y: 328, w: 200, h: 192 },
    ],
    // 踏板一直铺到墙根：跳上踏板台后顶着墙（左边界 / 大门）站住就算踩中
    switches: [plate("sw-1", 8, 424, 76), plate("sw-2", 346, 424, 76)],
    doors: [
      {
        id: "door",
        open: false,
        rect: { x: 430, y: 200, w: 100, h: 320 },
        switchIds: ["sw-1", "sw-2"],
        mode: "latch",
      },
    ],
    // 终点区 = 最高一级台阶的上方空间；往上留了近 200px，站在队友头上也算到达
    goal: { rect: { x: 764, y: 136, w: 196, h: 192 }, reachedBy: [] },
    // 出生在两座踏板台之间的地面上，互相留 5px 空隙
    spawnPoints: [105, 150, 195, 240, 285].map((x) => ({ x, y: 472 })),
    ticksLeft: LEVEL_TIME_TICKS,
  }),
  objective: (level, n) => {
    if (level.doors[0].open) return `大门已打开，踏板可以松开了！${toGoal(level, n)}`;
    const pressed = switchLabels(level, true);
    const missing = switchLabels(level, false);
    if (!pressed) return `两人同时踩住 ${missing} 号橙色踏板，才能打开大门！`;
    return `${pressed} 号已踩住别松开，还差 ${missing} 号！`;
  },
};

/* ------------------------------------------------------------------ */
/* 第 2 关 独木桥                                                       */
/* ------------------------------------------------------------------ */

const level2: LevelDef = {
  minPlayers: 2,
  tips: [
    "三根浮桩每根只站得下一个人，要一个一个跳过去",
    "前面的人跳走了，后面的人再起跳，别在空中撞到一起",
    "掉下去不要紧：往左走，从台阶爬回起点再来",
    "全员到达右岸的金色终点区即过关",
  ],
  // 两岸比沟底高 128px（跳不上去），沟底左端有一级 64px 的台阶可以爬回起点。
  // 浮桩宽 60、间隔 80：原地起跳（130px）正好落在下一根的正中附近。
  create: () => ({
    id: "narrow-bridge",
    name: "独木桥",
    platforms: [
      GROUND,
      { x: 0, y: 392, w: 230, h: 128 },
      // 台阶只有 40 宽：再宽就伸到第一根浮桩下面，从沟底起跳会顶到浮桩、上不了台阶
      { x: 230, y: 456, w: 40, h: 64 },
      // 浮桩悬空，下面留 96px 净空，掉下去的人可以从桩下走回左边
      { x: 310, y: 392, w: 60, h: 32 },
      { x: 450, y: 392, w: 60, h: 32 },
      { x: 590, y: 392, w: 60, h: 32 },
      { x: 730, y: 392, w: 230, h: 128 },
    ],
    switches: [],
    doors: [],
    goal: { rect: { x: 734, y: 200, w: 226, h: 192 }, reachedBy: [] },
    spawnPoints: [5, 50, 95, 140, 185].map((x) => ({ x, y: 344 })),
    ticksLeft: LEVEL_TIME_TICKS,
  }),
  objective: (level, n) =>
    `一个一个跳过浮桩，别挤！掉下去就从左边的台阶爬回来（到达 ${level.goal.reachedBy.length}/${n}）`,
};

/* ------------------------------------------------------------------ */
/* 第 3 关 叠罗汉                                                       */
/* ------------------------------------------------------------------ */

const level3: LevelDef = {
  minPlayers: 3,
  tips: [
    "踏板 ① 在左边的高台上，要叠三层才上得去",
    "先在中间的台阶左边叠两层，第三个人从台阶上跳到最上面",
    "叠好后只有最下面的人往左走，把整座塔运到高台边，其他人别动",
    "最上面的人跳上高台踩 ①，大门打开，全员进终点",
  ],
  // 高台 160px：踩着一个队友最多上 130px，踩着两个队友（96 + 82）才够，所以至少三人。
  // 台阶离高台 210px，站在台阶上叠两层往高台跳也够不到（最远飞到离高台 106px 处）。
  // 台阶是给第三层用的垫脚：叠好后由最下面的人把塔运过去。
  // 不用台阶也行——前两层错开站，第三个人踩着第一层露出的头顶上去——只是更难。
  create: () => ({
    id: "tower-carry",
    name: "叠罗汉",
    platforms: [
      GROUND,
      { x: 0, y: 360, w: 120, h: 160 },
      { x: 330, y: 456, w: 90, h: 64 },
    ],
    switches: [plate("sw-1", 8, 328, 104)],
    doors: [
      {
        id: "door",
        open: false,
        rect: { x: 670, y: 200, w: 80, h: 320 },
        switchIds: ["sw-1"],
        mode: "latch",
      },
    ],
    goal: { rect: { x: 760, y: 328, w: 200, h: 192 }, reachedBy: [] },
    // 出生在台阶和大门之间；高台与台阶之间的空地留给搬运
    spawnPoints: [430, 475, 520, 565, 610].map((x) => ({ x, y: 472 })),
    ticksLeft: LEVEL_TIME_TICKS,
  }),
  objective: (level, n) => {
    if (level.doors[0].open) return `大门已打开！${toGoal(level, n)}`;
    return "在台阶左边叠成三层，最下面的人把塔运到高台边，最上面的人跳上去踩 ①";
  },
};

/* ------------------------------------------------------------------ */
/* 第 4 关 守门人                                                       */
/* ------------------------------------------------------------------ */

const level4: LevelDef = {
  minPlayers: 4,
  tips: [
    "这扇门要一直按着才开：① ② 任何一个松开，门立刻关上",
    "① 是左墙高处的按钮：两个人靠墙叠起来，上面的人才碰得到",
    "② 是踏板台上的踏板，一个人踩住",
    "门开着时其他人穿过去，踩下台阶上的 ③，门就永久打开",
  ],
  // 按钮离地 56–88px：站在地上的人（0–48）碰不到，站在队友头上的人（48–96）正好碰到；
  // 跳起来碰到不算，所以下面的人也必须留在原地。
  // 两个岗位都在出生点左边、大门在右边：守门的三个人不会挡住过门的路。
  create: () => ({
    id: "gatekeepers",
    name: "守门人",
    platforms: [
      GROUND,
      // 踏板台离左墙 150px：站在台沿上的人碰不到按钮，叠在墙边的人也踩不到踏板
      { x: 150, y: 456, w: 100, h: 64 },
      // 门后的两级台阶：第一级铺满踏板 ③，去终点的人一定会踩到
      { x: 650, y: 456, w: 90, h: 64 },
      { x: 740, y: 392, w: 220, h: 128 },
    ],
    switches: [
      { id: "sw-1", pressed: false, kind: "button", rect: { x: 0, y: 432, w: 64, h: 32 } },
      plate("sw-2", 154, 424, 92),
      plate("sw-3", 654, 424, 86),
    ],
    doors: [
      {
        id: "door",
        open: false,
        rect: { x: 520, y: 200, w: 80, h: 320 },
        switchIds: ["sw-1", "sw-2"],
        mode: "hold",
        lockSwitchId: "sw-3",
        locked: false,
      },
    ],
    goal: { rect: { x: 744, y: 200, w: 216, h: 192 }, reachedBy: [] },
    spawnPoints: [270, 315, 360, 405, 450].map((x) => ({ x, y: 472 })),
    ticksLeft: LEVEL_TIME_TICKS,
  }),
  objective: (level, n) => {
    const door = level.doors[0];
    if (door.locked) return `大门已锁定，不会再关！${toGoal(level, n)}`;
    if (door.open) return "门开了！① ② 千万别松——其他人快穿过去，踩下台阶上的 ③ 把门锁住";
    const [buttonSw, plateSw] = level.switches;
    if (buttonSw.pressed) return "① 已按住别动，还差 ②：再来一个人踩住踏板台上的踏板";
    if (plateSw.pressed) return "② 已踩住别松开，还差 ①：两个人靠着左墙叠起来，上面的人才碰得到按钮";
    return "两人靠左墙叠起来按住高处的 ①，一人踩住 ②，门才会开——松开就关！";
  },
};

/* ------------------------------------------------------------------ */
/* 第 5 关 四方机关                                                     */
/* ------------------------------------------------------------------ */

const level5: LevelDef = {
  minPlayers: 4,
  tips: [
    "四块踏板 ① ② ③ ④ 要同时踩住，大门才会打开",
    "① 和 ③ 在高处，一个人跳不上去",
    "踩 ② 的人靠着左边高台站好，队友踩着他的头跳上 ①",
    "踩 ④ 的人靠着大门站好，队友踩着他的头跳上 ③",
  ],
  // 高处的踏板离地 176px：从 64px 的踏板台上单人最多到 146px，踩着队友（64 + 48 + 64）才上得去。
  // 垫脚的人正好站在低处的踏板上，所以四个人各占一块、缺一不可。
  create: () => ({
    id: "four-corners",
    name: "四方机关",
    platforms: [
      GROUND,
      // 左边一组：靠墙的高台 + 踏板台
      { x: 0, y: 344, w: 100, h: 176 },
      { x: 100, y: 456, w: 110, h: 64 },
      // 右边一组：悬空的高台（下面可以走人）+ 贴着大门的踏板台
      { x: 450, y: 344, w: 100, h: 32 },
      { x: 550, y: 456, w: 100, h: 64 },
    ],
    switches: [
      plate("sw-1", 8, 312, 84),
      plate("sw-2", 104, 424, 100),
      plate("sw-3", 456, 312, 88),
      plate("sw-4", 556, 424, 90),
    ],
    doors: [
      {
        id: "door",
        open: false,
        rect: { x: 650, y: 180, w: 80, h: 340 },
        switchIds: ["sw-1", "sw-2", "sw-3", "sw-4"],
        mode: "latch",
      },
    ],
    goal: { rect: { x: 740, y: 328, w: 220, h: 192 }, reachedBy: [] },
    spawnPoints: [215, 260, 305, 350, 395].map((x) => ({ x, y: 472 })),
    ticksLeft: LEVEL_TIME_TICKS,
  }),
  objective: (level, n) => {
    if (level.doors[0].open) return `大门已打开！${toGoal(level, n)}`;
    const pressed = switchLabels(level, true);
    const missing = switchLabels(level, false);
    if (!pressed) return "四块踏板要同时踩住！① ③ 在高处，要踩着队友的头才跳得上去";
    return `${pressed} 号已踩住别松开，还差 ${missing} 号！`;
  },
};

/* ------------------------------------------------------------------ */
/* 第 6 关 登顶旗杆                                                     */
/* ------------------------------------------------------------------ */

const level6: LevelDef = {
  minPlayers: 2,
  tips: [
    "最终关：过旗杆时叠得越高，旗子升得越高，每个人的得分都越高",
    "一层 100 · 两层 400 · 三层 800 · 四层 2000 · 五层 5000（全员都加）",
    "在台阶右边叠罗汉：一个人靠着矮台阶站在地上，第二个人从矮台阶走到他头上，其余的人从最高的台阶跳上去",
    "叠好后只有最下面的人往右走，把整座塔运过旗杆，其他人别动",
    "塔散了可以回来重叠；旗子升到顶就算完成挑战，时间到还没到顶则按最高的一次算",
  ],
  // 台阶是叠塔用的：64 和 128 两级正好让第 3、4、5 层的人跳得上去。
  // 旗杆离台阶 276px，从最高的台阶起跳也落不到旗杆下面（脚还在第三层高度时最远飞到 x=493），
  // 所以在台阶边叠好的塔要由最下面的人走 236px 运过去。
  // 不看「全员到达」而是看旗子有没有升到顶：大家已经习惯一路往右冲，各自冲过旗杆不应该让最终关 4 秒结束。
  create: () => ({
    id: "flagpole",
    name: "登顶旗杆",
    platforms: [
      GROUND,
      { x: 250, y: 456, w: 70, h: 64 },
      { x: 320, y: 392, w: 100, h: 128 },
      { x: 420, y: 456, w: 64, h: 64 },
    ],
    switches: [],
    doors: [],
    // 旗杆立在终点区的左沿，旗杆右边到墙的 200px 都算「过了旗杆」，五个人并排站得下
    goal: {
      rect: { x: 760, y: 216, w: 200, h: 304 },
      reachedBy: [],
      flag: { layers: 0, score: 0 },
    },
    spawnPoints: [5, 50, 95, 140, 185].map((x) => ({ x, y: 472 })),
    ticksLeft: LEVEL_TIME_TICKS,
  }),
  objective: (level) => {
    const flag = level.goal.flag;
    if (!flag) return "";
    if (flag.layers === 0) {
      return "在台阶右边叠罗汉，最下面的人把塔运过旗杆——叠得越高分越高！";
    }
    return `旗子升到第 ${flag.layers} 层，每人 ${flag.score} 分！回台阶边叠得更高再来一次`;
  },
};

export const LEVELS: readonly LevelDef[] = [level1, level2, level3, level4, level5, level6];
