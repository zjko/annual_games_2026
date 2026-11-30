import type { PieceKey, PlayerState, TeamId } from "../../shared/types.js";
import type { Grid } from "./board.js";

export type Piece = {
  playerId: string;
  key: PieceKey;
  rotation: number;
  x: number;
  y: number;
  fallMs: number;
  lockMs: number;
  lockResets: number;
};

export type PendingSpawn = { since: number };

export type TeamBoard = {
  id: TeamId;
  name: string;
  color: string;
  size: number;
  players: PlayerState[];
  grid: Grid;
  pieces: Map<string, Piece>;
  pending: Map<string, PendingSpawn>;
  score: number;
};
