import type { PlayerState } from "./types.js";

export type PlayerTitle = "architect" | "perfect" | "spire" | "actions" | "cornerstone";

export const TITLE_LABELS: Record<PlayerTitle, string> = {
  architect: "首席建筑师",
  perfect: "完美砖匠",
  spire: "塔尖大师",
  actions: "快手大师",
  cornerstone: "关键拼图",
};

export const TITLE_COLORS: Record<PlayerTitle, string> = {
  architect: "#FFD23F",
  perfect: "#FF9F1C",
  spire: "#22D3EE",
  actions: "#4CD97B",
  cornerstone: "#A78BFA",
};

export type PlayerWithTitle = PlayerState & {
  title: PlayerTitle;
  titleLabel: string;
  titleColor: string;
};

const PRIORITY: PlayerTitle[] = ["architect", "perfect", "spire", "actions", "cornerstone"];

type Metric = "correctCells" | "perfectBricks" | "roofCells" | "operations";

function compareForTitle(a: PlayerState, b: PlayerState, metric: Metric): number {
  const primary = b[metric] - a[metric];
  if (primary !== 0) return primary;
  // 同分时固定用这套顺序，最后按座位号，保证每次分配稳定。
  return (
    b.correctCells - a.correctCells ||
    b.perfectBricks - a.perfectBricks ||
    b.roofCells - a.roofCells ||
    b.operations - a.operations ||
    a.slot - b.slot
  );
}

/**
 * 每队内部按优先级分配称号，一人一个：
 * 首席建筑师（正确城堡砖最多）→ 完美砖匠（整块都在蓝图内最多）→
 * 塔尖大师（屋顶/金顶格最多）→ 快手大师（移动+旋转最多）→ 关键拼图（剩下的人）。
 *
 * 5v5 正好一人一个；本地 1v1～4v4 时，未用到的称号留空，但在场每个人仍有一个称号。
 */
export function assignTitles(players: readonly PlayerState[]): PlayerWithTitle[] {
  const remaining = [...players];
  const assigned = new Map<string, PlayerTitle>();

  const pick = (title: PlayerTitle, metric: Metric): void => {
    if (remaining.length === 0) return;
    let best = 0;
    for (let i = 1; i < remaining.length; i++) {
      if (compareForTitle(remaining[i], remaining[best], metric) < 0) best = i;
    }
    const [player] = remaining.splice(best, 1);
    assigned.set(player.id, title);
  };

  pick("architect", "correctCells");
  pick("perfect", "perfectBricks");
  pick("spire", "roofCells");
  pick("actions", "operations");
  for (const player of remaining) assigned.set(player.id, "cornerstone");

  return players.map((player) => {
    const title = assigned.get(player.id) ?? PRIORITY[PRIORITY.length - 1];
    return {
      ...player,
      title,
      titleLabel: TITLE_LABELS[title],
      titleColor: TITLE_COLORS[title],
    };
  });
}
