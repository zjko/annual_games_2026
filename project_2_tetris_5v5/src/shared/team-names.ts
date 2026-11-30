/**
 * 羊年主题队名池。
 * 每个房间随机抽两个不同的名字，再随机分给 A/B 两侧。
 */
export const TEAM_NAME_POOL = [
  "洋洋得意队",
  "喜气洋洋队",
  "三羊开泰队",
  "羊帆起航队",
  "羊眉吐气队",
  "羊羊得胜队",
  "羊羊洒洒队",
  "羊羊如意队",
] as const;

export function pickTeamNames(rng: () => number = Math.random): [string, string] {
  const pool = [...TEAM_NAME_POOL];
  const first = pool.splice(Math.floor(rng() * pool.length), 1)[0];
  const second = pool[Math.floor(rng() * pool.length)];
  return rng() < 0.5 ? [first, second] : [second, first];
}
