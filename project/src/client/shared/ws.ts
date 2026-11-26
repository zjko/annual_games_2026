import type { WsClientMessage, WsServerMessage } from "../../shared/types.js";

export function wsUrl(): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws`;
}

/**
 * 自动重连的 WebSocket 封装。
 *
 * 连接是异步建立的，send() 在连上之前会被丢弃，所以「加入房间」这类握手消息
 * 必须放在 onOpen 回调里发：这样首次连接和每次断线重连后都会重新握手。
 */
export class GameSocket {
  private ws: WebSocket | null = null;
  private listeners = new Set<(msg: WsServerMessage) => void>();
  private openHandlers = new Set<() => void>();
  private closeHandlers = new Set<() => void>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  connect(): void {
    const state = this.ws?.readyState;
    if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;

    const ws = new WebSocket(wsUrl());
    this.ws = ws;
    ws.onopen = () => {
      this.openHandlers.forEach((fn) => fn());
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as WsServerMessage;
        this.listeners.forEach((fn) => fn(msg));
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      this.closeHandlers.forEach((fn) => fn());
      this.reconnectTimer = setTimeout(() => this.connect(), 1500);
    };
  }

  send(msg: WsClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  onOpen(fn: () => void): void {
    this.openHandlers.add(fn);
  }

  onClose(fn: () => void): void {
    this.closeHandlers.add(fn);
  }

  onMessage(fn: (msg: WsServerMessage) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.listeners.clear();
  }
}
