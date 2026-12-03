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

/** Most devices one room holds. Beyond this, new sockets are turned away. */
const MAX_PEERS_PER_ROOM = 32;
/** Largest message a client may send. SDP and ICE candidates are a few KB at most. */
const MAX_MESSAGE_BYTES = 16 * 1024;
/**
 * Per-socket message rate, as a token bucket: bursts of up to BURST
 * messages (a WebRTC handshake trickles a dozen or so ICE candidates), then
 * RATE per second. Pings don't count: the runtime answers them.
 */
const MESSAGE_BURST = 60;
const MESSAGE_RATE_PER_SEC = 20;

/** Close codes the client acts on. */
const ROOM_FULL_CLOSE_CODE = 4503;
const POLICY_VIOLATION_CLOSE_CODE = 1008;
const MESSAGE_TOO_BIG_CLOSE_CODE = 1009;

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
  /**
   * Message budgets per socket. Kept in memory only: if the object hibernates
   * the buckets reset to full, which is fine since hibernation means the
   * room has been quiet.
   */
  private buckets = new WeakMap<WebSocket, { tokens: number; updatedAt: number }>();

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

    if (this.sessions().length >= MAX_PEERS_PER_ROOM) {
      server.accept();
      server.close(ROOM_FULL_CLOSE_CODE, "Room is full");
      return new Response(null, { status: 101, webSocket: client });
    }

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
    if (!session) return;

    if (typeof message !== "string") {
      this.closeForViolation(ws, POLICY_VIOLATION_CLOSE_CODE, "Binary messages aren't supported");
      return;
    }
    // Checked before parsing, so oversized messages cost almost nothing.
    // (UTF-16 length undercounts bytes by at most 3x, so this is a loose cap.)
    if (message.length > MAX_MESSAGE_BYTES) {
      this.closeForViolation(ws, MESSAGE_TOO_BIG_CLOSE_CODE, "Message too big");
      return;
    }
    if (!this.takeToken(ws)) {
      this.closeForViolation(ws, POLICY_VIOLATION_CLOSE_CODE, "Too many messages");
      return;
    }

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
        // Only well-formed signals to someone else are relayed
        if (typeof data.to !== "string" || data.to === session.id) break;
        if (!isSignalPayload(data.signal)) break;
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

  /** Spends one message from the socket's budget; false if it's out. */
  private takeToken(ws: WebSocket): boolean {
    const now = Date.now();
    const bucket = this.buckets.get(ws) ?? { tokens: MESSAGE_BURST, updatedAt: now };
    bucket.tokens = Math.min(
      MESSAGE_BURST,
      bucket.tokens + ((now - bucket.updatedAt) / 1000) * MESSAGE_RATE_PER_SEC,
    );
    bucket.updatedAt = now;
    this.buckets.set(ws, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  private closeForViolation(ws: WebSocket, code: number, reason: string) {
    const session = this.sessionOf(ws);
    console.warn(`Closing ${session?.id ?? "unknown"}: ${reason}`);
    this.dropSession(ws, code, reason);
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
  private dropSession(ws: WebSocket, code = 1000, reason = "Gone") {
    const session = this.sessionOf(ws);
    if (!session) return;
    ws.serializeAttachment(null); // so a later close/error event doesn't announce it twice
    try {
      ws.close(code, reason);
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

/**
 * A WebRTC signal as the client sends it: a session description
 * ({ sdp: { type, sdp } }) or an ICE candidate ({ candidate: {...} }).
 * Anything else isn't relayed.
 */
function isSignalPayload(signal: any): boolean {
  if (!signal || typeof signal !== "object" || Array.isArray(signal)) return false;
  const keys = Object.keys(signal);
  if (keys.length !== 1) return false;
  if (keys[0] === "sdp") {
    const sdp = signal.sdp;
    return !!sdp && typeof sdp === "object"
      && (sdp.type === "offer" || sdp.type === "answer")
      && typeof sdp.sdp === "string";
  }
  if (keys[0] === "candidate") {
    return !!signal.candidate && typeof signal.candidate === "object" && !Array.isArray(signal.candidate);
  }
  return false;
}
