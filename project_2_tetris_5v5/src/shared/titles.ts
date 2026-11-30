import type { PlayerState } from "./types.js";

export type PlayerTitle = "mvp" | "bricks" | "partner" | "actions" | "cornerstone";

export const TITLE_LABELS: Record<PlayerTitle, string> = {
  mvp: "团队MVP",
  bricks: "砖块大师",
  partner: "黄金搭档",
  actions: "操作大师",
  cornerstone: "关键拼图",
};

export const TITLE_COLORS: Record<PlayerTitle, string> = {
  mvp: "#FFD23F",
  bricks: "#FF9F1C",
  partner: "#4CD97B",
  actions: "#3D9BFF",
  cornerstone: "#A78BFA",
};

export type PlayerWithTitle = PlayerState & {
  title: PlayerTitle;
  titleLabel: string;
  titleColor: string;
};

const PRIORITY: PlayerTitle[] = ["mvp", "bricks", "partner", "actions", "cornerstone"];

type Metric = "triggeredLines" | "cellsPlaced" | "assistLines" | "operations";

function compareForTitle(a: PlayerState, b: PlayerState, metric: Metric): number {
  const primary = b[metric] - a[metric];
  if (primary !== 0) return primary;
  // 同分时固定用这套顺序，最后按座位号，保证每次分配稳定。
  return (
    b.triggeredLines - a.triggeredLines ||
    b.cellsPlaced - a.cellsPlaced ||
    b.assistLines - a.assistLines ||
    b.operations - a.operations ||
    a.slot - b.slot
  );
}

/**
 * 每队内部按优先级分配称号，一人一个：
 * 团队MVP（触发消行最多）→ 砖块大师（落定格数最多）→
 * 黄金搭档（助攻行最多）→ 操作大师（移动+旋转最多）→ 关键拼图（剩下的人）。
 *
 * 5v5 正好一人一个；6～10 人/队时，前四个给四项最佳，其余都拿关键拼图；
 * 人数不足 5 时未用到的称号留空，但在场每个人仍有一个称号。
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

  pick("mvp", "triggeredLines");
  pick("bricks", "cellsPlaced");
  pick("partner", "assistLines");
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
