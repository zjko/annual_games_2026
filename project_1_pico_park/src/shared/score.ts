import type { PlayerState, RankEntry } from "./types.js";
import { TICK_RATE } from "./types.js";

/*
 * 计分规则（个人得分，整局累计）：
 *
 *   机关生效   踩着它的那个角色 +10。「生效」指它参与打开了一扇门（或把门锁定）的那一刻；
 *              每个机关每关只算一次。
 *   完成挑战   过关时在场的每个人 +100。
 *   时间奖励   每关限时 5 分钟，过关时按剩余时间每 3 秒 +1，同样是每人都加。
 *   旗杆       最终关旗子每升高一档，在场的每个人都拿到这一档的分数（见 FLAG_SCORES）。
 *
 * 超时或被主持人跳过的关卡没有「完成挑战」和「时间奖励」，已经拿到的机关分和旗杆分保留。
 */

/** 每关的时限（秒）。 */
export const LEVEL_TIME_LIMIT = 300;
/** 机关生效时，踩着它的角色得分。 */
export const SCORE_SWITCH = 10;
/** 完成一关，每人得分。 */
export const SCORE_CLEAR = 100;
/** 时间奖励：剩余时间每多少秒算 1 分。 */
export const SECONDS_PER_BONUS_POINT = 3;

/** 新关卡开始时的剩余帧数。 */
export const LEVEL_TIME_TICKS = LEVEL_TIME_LIMIT * TICK_RATE;

/** 剩余帧数对应的时间奖励（不满 3 秒的零头不算）。 */
export function timeBonus(ticksLeft: number): number {
  return Math.floor(Math.max(0, ticksLeft) / TICK_RATE / SECONDS_PER_BONUS_POINT);
}

/**
 * 按得分从高到低排名。同分并列，并列的人按座位顺序排；
 * 两个第 1 名之后是第 3 名。
 */
export function rankPlayers(players: readonly PlayerState[]): RankEntry[] {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.slot - b.slot);
  return sorted.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    slot: p.slot,
    score: p.score,
    rank: 1 + sorted.filter((q) => q.score > p.score).length,
  }));
}
