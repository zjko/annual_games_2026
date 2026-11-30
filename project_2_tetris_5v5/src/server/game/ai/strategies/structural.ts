import { pieceCells } from "../../../../shared/tetromino.js";
import {
  clearRows,
  collidesGrid,
  collidesOccupied,
  fullRows,
  type Grid,
} from "../../board.js";
import type { BotPlan, BotStrategy } from "../types.js";

/**
 * 当前唯一保留的 AI 策略：v6 空洞优先。
 *
 * 1. 取所有等待中的机器人方块；
 * 2. 默认按当前 x 从左到右（左侧平均更高时从右到左）；
 * 3. 每决定一个，就用它的目标在虚拟棋盘上模拟落子；
 * 4. 下一个方块基于“上一个已落好”的虚拟局面决策；
 * 5. 评分由引擎的 chooseGroupPlacement 给出（含低位空洞/行缺口/顶部保护）。
 */
export const structuralStrategy: BotStrategy = {
  id: "structural",
  label: "v6 空洞优先",
  plan({ team, ai, plans }) {
    const pending: { player: (typeof team.players)[number]; piece: NonNullable<ReturnType<typeof team.pieces.get>> }[] = [];
    for (const player of team.players) {
      if (!player.isBot || !player.connected) continue;
      const piece = team.pieces.get(player.id);
      if (!piece) continue;
      const existing = plans.get(player.id);
      if (!existing || existing.piece !== piece) pending.push({ player, piece });
    }
    const rightFirst = ai.rightFirst(team);
    pending.sort((a, b) =>
      rightFirst
        ? b.piece.x - a.piece.x || b.player.slot - a.player.slot
        : a.piece.x - b.piece.x || a.player.slot - b.player.slot
    );

    const result: BotPlan[] = [];
    let virtual: Grid = team.grid.slice() as Grid;
    for (const chosen of pending) {
      const target = ai.chooseGroupPlacement(
        team,
        chosen.piece,
        chosen.player,
        virtual,
        true
      );
      result.push({
        piece: chosen.piece,
        rotation: target.rotation,
        x: target.x,
      });

      const occupied = ai.otherOccupied(team, chosen.player.id);
      let y = 0;
      while (
        !collidesGrid(
          virtual,
          ai.width,
          ai.height,
          pieceCells(chosen.piece.key, target.rotation, target.x, y + 1)
        ) &&
        !collidesOccupied(
          virtual,
          ai.width,
          ai.height,
          pieceCells(chosen.piece.key, target.rotation, target.x, y + 1),
          occupied
        )
      ) {
        y++;
      }
      for (const cell of pieceCells(
        chosen.piece.key,
        target.rotation,
        target.x,
        y
      )) {
        virtual[cell.y * ai.width + cell.x] = 1;
      }
      const rows = fullRows(virtual, ai.width, ai.height);
      virtual = clearRows(virtual, ai.width, ai.height, rows);
    }
    return { plans: result };
  },
};
