import express from "express";
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  CASTLE_ASCII,
  CASTLE_TARGET_CELLS,
} from "../shared/castle.js";
import type { WsClientMessage } from "../shared/types.js";
import { GameRoom } from "./game/room.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3002);
const PUBLIC_URL = process.env.PUBLIC_URL ?? "";
const ROOM_ID = process.env.ROOM_ID ?? "castle2026";

const app = express();
const httpServer = createServer(app);
const room = new GameRoom(ROOM_ID);

const staticDir = path.join(__dirname, "../client");
if (!fs.existsSync(path.join(staticDir, "display", "index.html"))) {
  console.warn("未找到前端静态文件，请先执行 npm run build");
}

app.use(express.json({ limit: "8kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, roomId: ROOM_ID, targetCells: CASTLE_TARGET_CELLS });
});

function controllerUrl(req: express.Request): string {
  const host =
    PUBLIC_URL || `${req.protocol}://${req.get("host") ?? `localhost:${PORT}`}`;
  return `${host.replace(/\/$/, "")}${room.joinPath()}`;
}

app.get("/api/join-url", (req, res) => {
  res.json({ url: controllerUrl(req), roomId: ROOM_ID });
});

app.get("/api/castle", (_req, res) => {
  res.json({
    width: BOARD_WIDTH,
    height: BOARD_HEIGHT,
    targetCells: CASTLE_TARGET_CELLS,
    ascii: CASTLE_ASCII,
  });
});

app.get("/api/qrcode", async (req, res) => {
  try {
    const png = await QRCode.toBuffer(controllerUrl(req), {
      type: "png",
      width: 360,
      margin: 2,
      color: { dark: "#0a0d18", light: "#ffffff" },
    });
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "no-store");
    res.send(png);
  } catch {
    res.status(500).json({ error: "二维码生成失败" });
  }
});

const sendDisplay = (_req: express.Request, res: express.Response) => {
  const display = path.join(staticDir, "display", "index.html");
  if (fs.existsSync(display)) {
    res.sendFile(display);
  } else {
    res.status(503).send("前端未构建，请执行 npm run build");
  }
};

const sendController = (_req: express.Request, res: express.Response) => {
  const file = path.join(staticDir, "controller", "index.html");
  if (fs.existsSync(file)) {
    res.sendFile(file);
  } else {
    res.status(503).send("前端未构建，请执行 npm run build");
  }
};

// 三个入口都直接返回同一份 HTML；HTML 里的 <base href="/display/"> 负责把
// ./display.css、./main.js 固定解析到 /display/ 下。
app.get("/", sendDisplay);
app.get(["/display", "/display/"], sendDisplay);
app.get(["/controller", "/controller/"], sendController);

app.use(
  express.static(staticDir, {
    index: false,
    redirect: false,
  })
);

const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

wss.on("connection", (ws, req) => {
  let role: "display" | "player" = "display";
  let playerId: string | undefined;
  let joined = false;

  const send = (payload: object) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(payload));
  };

  ws.on("message", (raw) => {
    let msg: WsClientMessage;
    try {
      const text = typeof raw === "string" ? raw : raw.toString("utf8");
      if (text.length > 4096) return;
      msg = JSON.parse(text) as WsClientMessage;
    } catch {
      send({ type: "error", message: "无效消息" });
      return;
    }

    if (msg.type === "ping") {
      send({ type: "pong" });
      return;
    }

    if (msg.type === "join" && !joined) {
      role = msg.role === "player" ? "player" : "display";
      const host =
        PUBLIC_URL ||
        (req.headers.host ? `http://${req.headers.host}` : `http://localhost:${PORT}`);
      const joinUrl = `${host.replace(/\/$/, "")}${room.joinPath()}`;

      if (role === "display") {
        joined = true;
        room.attachClient(ws, "display");
        send({ type: "welcome", joinUrl });
        return;
      }

      const existingToken = typeof msg.token === "string" ? msg.token : "";
      if (existingToken) {
        const pid = room.resolveToken(existingToken);
        if (pid) {
          playerId = pid;
          joined = true;
          room.attachClient(ws, "player", playerId);
          send({ type: "welcome", playerId, token: existingToken, joinUrl });
          return;
        }
      }

      const result = room.joinPlayer();
      if (!result) {
        send({ type: "error", message: "本局已满员或正在进行，请等下一局" });
        return;
      }
      playerId = result.playerId;
      joined = true;
      room.attachClient(ws, "player", playerId);
      send({ type: "welcome", playerId, token: result.token, joinUrl });
      return;
    }

    if (msg.type === "input" && role === "player" && playerId) {
      room.setInput(playerId, msg.dir);
      return;
    }

    if (msg.type === "rotate" && role === "player" && playerId) {
      room.rotate(playerId);
      return;
    }

    if (msg.type === "drop" && role === "player" && playerId) {
      room.drop(playerId);
      return;
    }

    if (msg.type === "start" && role === "display") {
      room.requestStart();
      return;
    }

    if (msg.type === "reset" && role === "display") {
      room.reset();
      return;
    }

    if (msg.type === "clear-seats" && role === "display") {
      room.clearSeats();
      return;
    }
  });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`5v5 堆城堡运行于 http://0.0.0.0:${PORT}`);
  console.log(
    `房间号: ${ROOM_ID}，每队 ${process.env.MIN_TEAM_SIZE ?? 5}～${process.env.MAX_TEAM_SIZE ?? 5} 人`
  );
});
