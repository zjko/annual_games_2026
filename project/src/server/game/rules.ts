import { SCORE_CLEAR, SCORE_SWITCH, timeBonus } from "../../shared/score.js";
import type { LevelState, PlayerState, Rect, SwitchState } from "../../shared/types.js";
import { FLAG_SCORES, PLAYER_H } from "../../shared/types.js";
import { playerBodyRect, playerFootRect } from "./physics.js";

/*
 * 关卡规则：踏板、门、终点的判定，以及随之发生的得分（计分规则见 src/shared/score.ts）。
 * 这里只依赖关卡数据和角色位置，不碰网络和计时器，方便用脚本直接模拟（scripts/verify-levels.ts）。
 */

function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function containsCenter(outer: Rect, inner: Rect): boolean {
  const cx = inner.x + inner.w / 2;
  const cy = inner.y + inner.h / 2;
  return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;
}

/** 这一帧角色不能穿过的地形：平台 + 所有关着的门。 */
export function solidTerrain(level: LevelState): Rect[] {
  const closedDoors = level.doors.filter((d) => !d.open).map((d) => d.rect);
  return closedDoors.length > 0 ? [...level.platforms, ...closedDoors] : level.platforms;
}

function presses(sw: SwitchState, p: PlayerState): boolean {
  if (sw.kind === "button") {
    // 高处按钮：必须站稳（踩在队友头上）才算，跳起来蹭到不算
    return p.grounded && overlap(sw.rect, playerBodyRect(p));
  }
  return containsCenter(sw.rect, playerFootRect(p));
}

/**
 * 机关生效（参与打开了一扇门，或者把门锁定）：踩着它的角色得分。
 * 每个机关每关只算一次，所以来回踩、反复开关门都刷不了分。
 */
function scoreSwitch(sw: SwitchState | undefined, players: PlayerState[]): void {
  if (!sw || sw.scored) return;
  const holder = players.find((p) => p.id === sw.heldBy);
  if (!holder) return;
  holder.score += SCORE_SWITCH;
  sw.scored = true;
}

/** 旗杆最多能升到第几层：五层封顶，人不够时按在场人数算。 */
function topLayer(playerCount: number): number {
  return Math.max(1, Math.min(FLAG_SCORES.length - 1, playerCount));
}

/** 过了旗杆的角色站在第几层：站在地上是 1，每踩一个队友加 1。 */
function flagLayer(poleBottom: number, p: PlayerState): number {
  const feetHeight = poleBottom - (p.y + PLAYER_H);
  const layer = Math.floor((feetHeight + PLAYER_H / 2) / PLAYER_H) + 1;
  return Math.max(1, Math.min(FLAG_SCORES.length - 1, layer));
}

/**
 * 角色移动之后调用：走一帧时间，更新踏板、门和终点，并把这一帧挣到的分记到角色身上。
 * 原地修改 level 和 players。
 */
export function updateLevel(level: LevelState, players: PlayerState[]): void {
  level.ticksLeft = Math.max(0, level.ticksLeft - 1);

  const byId = new Map(level.switches.map((sw) => [sw.id, sw]));
  const pressed = new Set<string>();
  for (const sw of level.switches) {
    const on = players.filter((p) => presses(sw, p));
    sw.pressed = on.length > 0;
    // 先踩上来的人一直算他的，直到他离开
    if (!on.some((p) => p.id === sw.heldBy)) sw.heldBy = on[0]?.id;
    if (sw.pressed) pressed.add(sw.id);
  }

  for (const door of level.doors) {
    const held = door.switchIds.every((id) => pressed.has(id));
    if (door.mode === "latch") {
      if (held) door.open = true;
    } else {
      if (door.lockSwitchId && pressed.has(door.lockSwitchId)) {
        door.locked = true;
        scoreSwitch(byId.get(door.lockSwitchId), players);
      }
      door.open = held || door.locked === true;
    }
    // 门是被这几个机关一起打开的：此刻踩着它们的人各得一份
    if (held) for (const id of door.switchIds) scoreSwitch(byId.get(id), players);
  }

  const goal = level.goal;
  const inGoal = players.filter((p) => overlap(goal.rect, playerBodyRect(p)));

  if (goal.flag) {
    const flag = goal.flag;
    for (const p of inGoal) {
      // 站稳了才算，飞身扑过去不算——高度只能靠叠罗汉
      if (!p.grounded) continue;
      const layer = flagLayer(goal.rect.y + goal.rect.h, p);
      if (layer > flag.layers) {
        // 旗子是全队一起升上去的：每个人都拿到新旧两档之间的差额
        const gained = FLAG_SCORES[layer] - flag.score;
        for (const q of players) q.score += gained;
        flag.layers = layer;
        flag.score = FLAG_SCORES[layer];
      }
    }
    return;
  }

  // 只统计还在场的玩家：中途离开的人不占过关名额
  const present = new Set(players.map((p) => p.id));
  const reached = new Set(goal.reachedBy.filter((id) => present.has(id)));
  for (const p of inGoal) reached.add(p.id);
  goal.reachedBy = [...reached];
}

/**
 * 完成挑战的条件。
 * 普通关：所有在场玩家都到达过终点，且至少 2 人。
 * 旗杆关：旗子升到了最高层。
 */
export function isLevelCleared(level: LevelState, players: PlayerState[]): boolean {
  const flag = level.goal.flag;
  if (flag) return flag.layers >= topLayer(players.length);
  return players.length >= 2 && level.goal.reachedBy.length >= players.length;
}

/** 本关时间用完了。先判断 isLevelCleared：压着最后一帧完成的算完成。 */
export function isTimeUp(level: LevelState): boolean {
  return level.ticksLeft <= 0;
}

/**
 * 完成挑战时调用一次：在场的每个人加过关分和时间奖励。
 * 返回每人各加了多少，用来写结算文字。
 */
export function awardClear(level: LevelState, players: PlayerState[]): { clear: number; time: number } {
  const time = timeBonus(level.ticksLeft);
  for (const p of players) p.score += SCORE_CLEAR + time;
  return { clear: SCORE_CLEAR, time };
}
