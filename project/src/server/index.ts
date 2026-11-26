import express from "express";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";
import { GameRoom } from "./game/room.js";
import type { WsClientMessage } from "../shared/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_URL = process.env.PUBLIC_URL ?? "";
const ROOM_ID = process.env.ROOM_ID ?? "annual2026";

const app = express();
const httpServer = createServer(app);
const room = new GameRoom(ROOM_ID);

import fs from "node:fs";

const staticDir = path.join(__dirname, "../client");
if (!fs.existsSync(path.join(staticDir, "display", "index.html"))) {
  console.warn("未找到前端静态文件，请先执行 npm run build");
}

app.use(express.json({ limit: "8kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, roomId: ROOM_ID });
});

app.get("/api/join-url", (_req, res) => {
  const host = PUBLIC_URL || `${_req.protocol}://${_req.get("host") ?? `localhost:${PORT}`}`;
  const url = `${host.replace(/\/$/, "")}/controller/?room=${encodeURIComponent(ROOM_ID)}`;
  res.json({ url, roomId: ROOM_ID, minPlayers: room.snapshot().minPlayers });
});

app.get("/api/qrcode", async (req, res) => {
  try {
    const host = PUBLIC_URL || `${req.protocol}://${req.get("host") ?? `localhost:${PORT}`}`;
    const url = `${host.replace(/\/$/, "")}/controller/?room=${encodeURIComponent(ROOM_ID)}`;
    const png = await QRCode.toBuffer(url, {
      type: "png",
      width: 320,
      margin: 2,
      color: { dark: "#1a1a2e", light: "#ffffff" },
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

// 页面路由必须在 static 之前，且不与 static 的 trailing-slash 重定向打架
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
      if (role === "display") {
        joined = true;
        room.attachClient(ws, "display");
        const host =
          PUBLIC_URL ||
          (req.headers.host ? `http://${req.headers.host}` : `http://localhost:${PORT}`);
        send({
          type: "welcome",
          joinUrl: `${host.replace(/\/$/, "")}/controller/?room=${encodeURIComponent(ROOM_ID)}`,
        });
        return;
      }

      const existingToken = typeof msg.token === "string" ? msg.token : "";
      if (existingToken) {
        const pid = room.resolveToken(existingToken);
        if (pid) {
          playerId = pid;
          joined = true;
          room.attachClient(ws, "player", playerId);
          const host =
            PUBLIC_URL ||
            (req.headers.host ? `http://${req.headers.host}` : `http://localhost:${PORT}`);
          send({
            type: "welcome",
            playerId,
            token: existingToken,
            joinUrl: `${host.replace(/\/$/, "")}${room.getJoinPath(existingToken)}`,
          });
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
      const host =
        PUBLIC_URL ||
        (req.headers.host ? `http://${req.headers.host}` : `http://localhost:${PORT}`);
      send({
        type: "welcome",
        playerId,
        token: result.token,
        joinUrl: `${host.replace(/\/$/, "")}${room.getJoinPath(result.token)}`,
      });
      return;
    }

    if (msg.type === "input" && role === "player" && playerId) {
      room.setInput(playerId, msg.input);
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

    if (msg.type === "skip" && role === "display") {
      room.skipLevel();
      return;
    }
  });

  ws.on("close", () => {
    // room handles detach in attachClient close handler
  });
});

setInterval(() => room.broadcast(), 500);

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`PICO PARK 年会版运行于 http://0.0.0.0:${PORT}`);
  console.log(`房间号: ${ROOM_ID}，最少开局人数: ${room.snapshot().minPlayers}`);
});