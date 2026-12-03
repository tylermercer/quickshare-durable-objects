import { DurableObject } from "cloudflare:workers";

/** What we remember about each socket. Stored on the socket so it survives hibernation. */
type Session = {
  id: string;
  name: string;
  /** When the socket connected, for sockets that haven't pinged yet. */
  connectedAt: number;
};

/** Clients send this every 3 seconds; the runtime answers without waking the object. */
const PING = JSON.stringify({ type: "ping" });
const PONG = JSON.stringify({ type: "pong" });

/** A socket that hasn't pinged for this long is treated as gone. */
const SESSION_TIMEOUT_MS = 12_000;
/** How often to look for gone sockets while anyone is connected. */
const SWEEP_INTERVAL_MS = 15_000;

/**
 * One room's signaling: who is here, and relaying WebRTC signals between
 * them.
 *
 * Uses the WebSocket Hibernation API: between messages the object can be
 * evicted from memory while its sockets stay open, so idle rooms (and idle
 * or abandoned connections) cost close to nothing. Pings are answered by the
 * runtime's auto-response, which doesn't wake the object, and an alarm
 * sweeps out sockets that stopped pinging.
 */
export class SignalingServer extends DurableObject {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async fetch(request: Request) {
    const upgradeHeader = request.headers.get("Upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return new Response("Expected Upgrade: websocket", { status: 426 });
    }

    const url = new URL(request.url);
    const roomId = url.searchParams.get("roomId") || "default";

    const [client, server] = Object.values(new WebSocketPair());
    const session: Session = {
      id: crypto.randomUUID(),
      name: this.generateName(),
      connectedAt: Date.now(),
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(session);

    this.broadcast({ type: "peer-joined", peer: { id: session.id, name: session.name } }, server);

    const peers = this.sessions()
      .filter(([ws]) => ws !== server)
      .map(([, s]) => ({ id: s.id, name: s.name }));
    server.send(JSON.stringify({
      type: "welcome",
      id: session.id,
      name: session.name,
      roomId,
      peers,
    }));

    await this.ensureSweepScheduled();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const session = this.sessionOf(ws);
    if (!session || typeof message !== "string") return;

    let data: any;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }

    switch (data?.type) {
      case "ping":
        // Normally answered by the auto-response without reaching here
        this.trySend(ws, PONG);
        break;
      case "signal":
        this.sendToPeer(data.to, {
          type: "signal",
          from: session.id,
          signal: data.signal,
        });
        break;
    }
  }

  async webSocketClose(ws: WebSocket) {
    this.dropSession(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.dropSession(ws);
  }

  /** Removes sockets that stopped pinging, and keeps sweeping while anyone is connected. */
  async alarm() {
    const now = Date.now();
    for (const [ws, session] of this.sessions()) {
      const lastSeen = Math.max(
        session.connectedAt,
        this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0,
      );
      if (now - lastSeen > SESSION_TIMEOUT_MS) {
        this.dropSession(ws);
      }
    }
    if (this.ctx.getWebSockets().length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
    }
  }

  private async ensureSweepScheduled() {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
    }
  }

  private sessionOf(ws: WebSocket): Session | null {
    return (ws.deserializeAttachment() as Session | null) ?? null;
  }

  /** Every open socket in this room with its session. */
  private sessions(): [WebSocket, Session][] {
    const result: [WebSocket, Session][] = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const session = this.sessionOf(ws);
      if (session) result.push([ws, session]);
    }
    return result;
  }

  /** Closes a socket (if it isn't already) and tells everyone else it left, once. */
  private dropSession(ws: WebSocket) {
    const session = this.sessionOf(ws);
    if (!session) return;
    ws.serializeAttachment(null); // so a later close/error event doesn't announce it twice
    try {
      ws.close(1000, "Gone");
    } catch {
      // already closed
    }
    this.broadcast({ type: "peer-left", id: session.id }, ws);
  }

  private trySend(ws: WebSocket, message: string) {
    try {
      ws.send(message);
    } catch {
      // The socket is closing; its close event will clean up
    }
  }

  private broadcast(message: unknown, exclude?: WebSocket) {
    const msgString = JSON.stringify(message);
    for (const [ws] of this.sessions()) {
      if (ws !== exclude) this.trySend(ws, msgString);
    }
  }

  private sendToPeer(peerId: unknown, message: unknown) {
    if (typeof peerId !== "string") return;
    const target = this.sessions().find(([, s]) => s.id === peerId);
    if (target) this.trySend(target[0], JSON.stringify(message));
  }

  private generateName() {
    const boats = ["Schooner", "Cutter", "Sloop", "Yacht", "Canoe", "Kayak", "Galleon", "Frigate"];
    const adjectives = ["Swift", "Sturdy", "Nimble", "Majestic", "Silent", "Brave", "Ancient", "Modern"];
    return `${adjectives[Math.floor(Math.random() * adjectives.length)]} ${boats[Math.floor(Math.random() * boats.length)]}`;
  }
}
