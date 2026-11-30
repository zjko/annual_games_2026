import type { PlayerInput, PlayerState, Rect, Vec2 } from "../../shared/types.js";
import { PHYSICS_DT, PLAYER_H, PLAYER_W, WORLD_W } from "../../shared/types.js";

const GRAVITY = 2200;
const MOVE_SPEED = 280;
const JUMP_VELOCITY = -620;
const MAX_FALL_SPEED = 1400;
const FRICTION_GROUND = 0.82;
const AIR_CONTROL = 0.65;

/** 贴边不算重叠：角色被推到障碍物边上后会有极小的浮点误差。 */
const EPS = 1e-6;
/** 判断「脚踩在某个表面上」时允许的高度误差。 */
const SUPPORT_EPS = 0.5;
/** 掉出世界下方多远后回到出生点（现有关卡都没有无底坑，留给以后的关卡）。 */
const FALL_OUT_Y = 700;

const NO_INPUT: PlayerInput = { left: false, right: false, jump: false };

function overlaps(x: number, y: number, s: Rect): boolean {
  return (
    x < s.x + s.w - EPS &&
    x + PLAYER_W > s.x + EPS &&
    y < s.y + s.h - EPS &&
    y + PLAYER_H > s.y + EPS
  );
}

export function normalizeInput(input: PlayerInput): PlayerInput {
  const left = input.left;
  const right = input.right && !left;
  return { left, right, jump: input.jump };
}

/**
 * 找出 p 正踩着的队友（没有，或者同时踩着地形时返回 null）。
 * 踩着队友的人会被队友带着一起水平移动。
 */
function findCarrier(p: PlayerState, players: PlayerState[], terrain: Rect[]): PlayerState | null {
  if (!p.grounded) return null;
  const feet = p.y + PLAYER_H;

  for (const s of terrain) {
    const onTop = Math.abs(feet - s.y) <= SUPPORT_EPS;
    if (onTop && p.x < s.x + s.w - EPS && p.x + PLAYER_W > s.x + EPS) return null;
  }

  let best: PlayerState | null = null;
  let bestOverlap = EPS;
  for (const q of players) {
    if (q === p || Math.abs(feet - q.y) > SUPPORT_EPS) continue;
    const overlap = Math.min(p.x, q.x) + PLAYER_W - Math.max(p.x, q.x);
    if (overlap > bestOverlap) {
      best = q;
      bestOverlap = overlap;
    }
  }
  return best;
}

/**
 * 推进一个角色一帧。solids 是它这一帧不能穿过的所有矩形（地形 + 其他角色）。
 *
 * 先走水平、再走垂直，两个方向分别解决碰撞：
 * - 水平撞到东西就停在它旁边（角色之间互相挡路，不能推动对方）；
 * - 下落撞到东西就站在它上面（所以可以站在队友头上）；
 * - 上升撞到东西就被顶住（所以头上站着人时跳不起来）。
 *
 * 如果一开始就和某个矩形重叠（正常不会发生），这一帧就忽略它，让角色自己走出来，
 * 而不是把角色瞬移到别处。
 */
function stepOne(p: PlayerState, input: PlayerInput, solids: Rect[], carryDx: number): void {
  const inp = normalizeInput(input);
  let { vx, vy } = p;
  const control = p.grounded ? 1 : AIR_CONTROL;

  if (inp.left) {
    vx -= MOVE_SPEED * control * PHYSICS_DT * 8;
    p.facing = -1;
  } else if (inp.right) {
    vx += MOVE_SPEED * control * PHYSICS_DT * 8;
    p.facing = 1;
  }
  if (p.grounded) vx *= FRICTION_GROUND;
  vx = Math.max(-MOVE_SPEED, Math.min(MOVE_SPEED, vx));

  if (inp.jump && p.grounded) vy = JUMP_VELOCITY;
  vy = Math.min(vy + GRAVITY * PHYSICS_DT, MAX_FALL_SPEED);

  // ---- 水平 ----
  const dx = vx * PHYSICS_DT + carryDx;
  let x = p.x + dx;

  // 世界左右边界是墙：角色不会跑出大屏画面
  if (x < 0) {
    x = 0;
    vx = 0;
  } else if (x > WORLD_W - PLAYER_W) {
    x = WORLD_W - PLAYER_W;
    vx = 0;
  }

  for (const s of solids) {
    if (!overlaps(x, p.y, s) || overlaps(p.x, p.y, s)) continue;
    if (dx > 0) {
      x = Math.min(x, s.x - PLAYER_W);
    } else {
      x = Math.max(x, s.x + s.w);
    }
    vx = 0;
  }

  // ---- 垂直 ----
  const dy = vy * PHYSICS_DT;
  let y = p.y + dy;
  let grounded = false;

  for (const s of solids) {
    if (!overlaps(x, y, s) || overlaps(x, p.y, s)) continue;
    if (dy > 0) {
      y = Math.min(y, s.y - PLAYER_H);
      grounded = true;
    } else {
      y = Math.max(y, s.y + s.h);
    }
    vy = 0;
  }

  p.x = x;
  p.y = y;
  p.vx = vx;
  p.vy = vy;
  p.grounded = grounded;
}

/**
 * 推进所有角色一帧（原地修改 players 里的对象）。
 *
 * 角色之间是实心的。按「从下到上」的顺序逐个移动，每个角色都把其他角色当前的位置
 * 当成障碍物；这样被踩着的人总是先动，站在他头上的人再跟着平移同样的距离。
 */
export function stepPlayers(
  players: PlayerState[],
  inputs: ReadonlyMap<string, PlayerInput>,
  terrain: Rect[],
  spawnOf: (p: PlayerState) => Vec2
): void {
  const carrierOf = new Map<string, PlayerState>();
  for (const p of players) {
    const carrier = findCarrier(p, players, terrain);
    if (carrier) carrierOf.set(p.id, carrier);
  }

  const order = [...players].sort((a, b) => b.y - a.y);
  const movedX = new Map<string, number>();

  for (const p of order) {
    const solids = terrain.concat(players.filter((q) => q !== p).map(playerBodyRect));
    const carrier = carrierOf.get(p.id);
    const carryDx = carrier ? movedX.get(carrier.id) ?? 0 : 0;
    const startX = p.x;

    stepOne(p, inputs.get(p.id) ?? NO_INPUT, solids, carryDx);
    movedX.set(p.id, p.x - startX);

    if (p.y > FALL_OUT_Y) {
      const spawn = spawnOf(p);
      p.x = spawn.x;
      p.y = spawn.y;
      p.vx = 0;
      p.vy = 0;
      p.grounded = false;
    }
  }
}

export function playerFootRect(p: PlayerState): Rect {
  return { x: p.x, y: p.y + PLAYER_H - 8, w: PLAYER_W, h: 12 };
}

export function playerBodyRect(p: PlayerState): Rect {
  return { x: p.x, y: p.y, w: PLAYER_W, h: PLAYER_H };
}
