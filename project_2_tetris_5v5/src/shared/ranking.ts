import type { PlayerState, TeamState } from "./types.js";

export type RankedPlayer = PlayerState & {
  teamName: string;
  teamColor: string;
  rank: number;
};

/**
 * 游戏结束后的个人排名：按得分倒排，同分并列同名次，名次顺延（1、1、3）。
 * 同分时按队伍、队内座位排序，保证显示顺序稳定。
 */
export function rankPlayers(teams: readonly TeamState[]): RankedPlayer[] {
  const all = teams.flatMap((team) =>
    team.players.map((player) => ({
      ...player,
      teamName: team.name,
      teamColor: team.color,
    }))
  );

  all.sort(
    (a, b) =>
      b.score - a.score ||
      a.team - b.team ||
      a.slot - b.slot ||
      a.name.localeCompare(b.name, "zh-CN")
  );

  let rank = 0;
  let previousScore: number | null = null;
  return all.map((player, index) => {
    if (player.score !== previousScore) {
      rank = index + 1;
      previousScore = player.score;
    }
    return { ...player, rank };
  });
}
