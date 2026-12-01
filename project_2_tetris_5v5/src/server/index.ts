import express from "express";
import { createServer } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";
import { GameRoom } from "./game/room.js";
import type { WsClientMessage } from "../shared/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
const PUBLIC_URL = process.env.PUBLIC_URL ?? "";
const ROOM_ID = process.env.ROOM_ID ?? "tetris2026";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "yyy";

const app = express();
const httpServer = createServer(app);
const room = new GameRoom(ROOM_ID);
app.use(express.json({ limit: "8kb" }));

const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;
const adminSessions = new Map<string, number>();
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function passwordMatches(input: unknown): boolean {
  if (typeof input !== "string") return false;
  const a = Buffer.from(input);
  const b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function issueAdminToken(): string {
  const token = randomUUID().replace(/-/g, "");
  adminSessions.set(token, Date.now() + ADMIN_SESSION_MS);
  return token;
}

function adminTokenValid(token: unknown): boolean {
  if (typeof token !== "string" || !token) return false;
  const expiresAt = adminSessions.get(token);
  if (!expiresAt) return false;
  if (expiresAt < Date.now()) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function loginRateOk(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}

app.post("/api/admin/login", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!loginRateOk(ip)) {
    res.status(429).json({ error: "尝试次数过多，请稍后再试" });
    return;
  }
  if (!passwordMatches(req.body?.password)) {
    res.status(401).json({ error: "密码错误" });
    return;
  }
  loginAttempts.delete(ip);
  res.json({ token: issueAdminToken() });
});

import fs from "node:fs";

const staticDir = path.join(__dirname, "../client");
if (!fs.existsSync(path.join(staticDir, "display", "index.html"))) {
  console.warn("未找到前端静态文件，请先执行 npm run build");
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, roomId: ROOM_ID });
});

function controllerUrl(req: express.Request): string {
  const host =
    PUBLIC_URL || `${req.protocol}://${req.get("host") ?? `localhost:${PORT}`}`;
  return `${host.replace(/\/$/, "")}${room.joinPath()}`;
}

app.get("/api/join-url", (req, res) => {
  res.json({ url: controllerUrl(req), roomId: ROOM_ID });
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
// ./display.css、./main.js 固定解析到 /display/ 下。这样 /、/display、/display/
// 都能正确加载资源，不需要依赖尾斜杠重定向（Express 默认 strict routing=false，
// 对 /display 和 /display/ 做两条重定向路由会互相匹配，形成重定向循环）。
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
  let isAdmin = false;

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
      send({ type: "pong", t: msg.t });
      return;
    }

    if (msg.type === "latency" && role === "player" && playerId) {
      room.setLatency(playerId, msg.ms);
      return;
    }

    if (msg.type === "join" && !joined) {
      role = msg.role === "player" ? "player" : "display";
      const host =
        PUBLIC_URL ||
        (req.headers.host ? `http://${req.headers.host}` : `http://localhost:${PORT}`);
      const joinUrl = `${host.replace(/\/$/, "")}${room.joinPath()}`;

      if (role === "display") {
        if (!adminTokenValid(msg.adminToken)) {
          send({ type: "error", message: "管理员密码已失效，请重新登录" });
          return;
        }
        isAdmin = true;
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

    if (msg.type === "ready" && role === "player" && playerId) {
      room.setReady(playerId, msg.name);
      return;
    }

    if (msg.type === "input" && role === "player" && playerId) {
      room.setInput(playerId, msg.dir);
      return;
    }

    if (msg.type === "soft-drop" && role === "player" && playerId) {
      room.setSoftDrop(playerId, msg.active);
      return;
    }

    if (msg.type === "rotate" && role === "player" && playerId) {
      room.rotate(playerId);
      return;
    }

    if (msg.type === "start" && role === "display" && isAdmin) {
      room.requestStart();
      return;
    }

    if (msg.type === "reset" && role === "display" && isAdmin) {
      if (!passwordMatches(msg.password)) {
        send({ type: "error", message: "密码错误，未退回准备阶段" });
        return;
      }
      room.reset();
      return;
    }

    if (msg.type === "kick" && role === "display" && isAdmin) {
      room.kickPlayer(msg.playerId);
      return;
    }

    if (msg.type === "move" && role === "display" && isAdmin) {
      room.movePlayer(msg.playerId, msg.team, msg.slot);
      return;
    }

    if (msg.type === "close-seat" && role === "display" && isAdmin) {
      room.setSeatClosed(msg.team, msg.slot, msg.closed);
      return;
    }

    if (msg.type === "add-bot" && role === "display" && isAdmin) {
      room.addBot();
      return;
    }

    if (msg.type === "clear-seats" && role === "display" && isAdmin) {
      room.clearSeats();
      return;
    }
  });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`羊羊方块总动员运行于 http://0.0.0.0:${PORT}`);
  console.log(`房间号: ${ROOM_ID}，每队 ${process.env.MIN_TEAM_SIZE ?? 5}～${process.env.MAX_TEAM_SIZE ?? 10} 人`);
});
