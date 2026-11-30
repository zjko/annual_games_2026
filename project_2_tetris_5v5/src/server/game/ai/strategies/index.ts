import type { BotStrategy, BotStrategyId } from "../types.js";
import { structuralStrategy } from "./structural.js";

export const BOT_STRATEGIES: Record<BotStrategyId, BotStrategy> = {
  structural: structuralStrategy,
};

export const DEFAULT_BOT_STRATEGY: BotStrategyId = "structural";

export function getStrategy(id: string | undefined): BotStrategy {
  return (
    BOT_STRATEGIES[id as BotStrategyId] ??
    BOT_STRATEGIES[DEFAULT_BOT_STRATEGY]
  );
}
