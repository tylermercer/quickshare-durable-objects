import type { SSRManifest } from 'astro';
import { App } from 'astro/app';
import { handle } from '@astrojs/cloudflare/handler';
import { SignalingServer } from './lib/SignalingServer';
import { ipRoomToken, roomIdOf, verifyRoomToken } from '@utils/roomToken';

export { SignalingServer };

function getIpGroup(ip: string): string {
  if (ip.includes(":")) {
    // IPv6: Group by /64 prefix (the first 4 hextets)
    const parts = ip.split(":");
    // Normalize condensed IPv6 addresses if necessary
    // But Cloudflare's cf-connecting-ip is usually normalized or at least consistent.
    // A simple way to get the /64 is to take the first 4 parts.
    // If there are fewer than 4 parts (e.g. ::1), we'll just use the whole thing.
    return parts.slice(0, 4).join(":");
  }
  // IPv4: Group by the full IP (standard NAT behavior)
  return ip;
}

/** WebSocket close code sent when a `?room=` token is missing a valid signature. */
const INVALID_ROOM_CLOSE_CODE = 4400;

/**
 * Accepts the WebSocket and immediately closes it with a reason, so the
 * client can tell "this room link is bad" apart from a network failure
 * (a plain HTTP error on an upgrade request just looks like a dropped socket).
 */
function rejectWebSocket(code: number, reason: string): Response {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

export function createExports(manifest: SSRManifest) {
  const app = new App(manifest);
  return {
    default: {
      async fetch(request: Request, env: Env, ctx: ExecutionContext) {
        const url = new URL(request.url);
        if (url.pathname === '/api/signaling') {
          if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
            return new Response('Expected Upgrade: websocket', { status: 426 });
          }
          // Browsers send Origin on every WebSocket handshake and don't apply
          // CORS to them, so without this check any website could open a
          // socket from its visitors' browsers and join their network's room.
          if (request.headers.get('Origin') !== url.origin) {
            return new Response('Forbidden', { status: 403 });
          }
          const secret = env.ROOM_SECRET;
          if (!secret) {
            console.error('ROOM_SECRET is not set; refusing signaling connections.');
            return new Response('Server misconfigured', { status: 500 });
          }

          const ip = request.headers.get('cf-connecting-ip') || 'unknown';
          const ipGroup = getIpGroup(ip);
          const { success } = await env.SIGNALING_CONNECT_LIMITER.limit({ key: ipGroup });
          if (!success) {
            return new Response('Too many connections', { status: 429 });
          }

          let roomToken: string;
          const roomParam = url.searchParams.get('room');
          if (roomParam) {
            if (!(await verifyRoomToken(secret, roomParam))) {
              return rejectWebSocket(INVALID_ROOM_CLOSE_CODE, 'Invalid room');
            }
            roomToken = roomParam;
          } else {
            roomToken = await ipRoomToken(secret, ipGroup);
          }

          const stub = env.SIGNALING_SERVER.getByName(`room:${roomIdOf(roomToken)}`);

          const stubUrl = new URL(request.url);
          stubUrl.search = '';
          stubUrl.searchParams.set('roomId', roomToken);
          return stub.fetch(new Request(stubUrl.toString(), request));
        }
        // handle() declares its own Request (from the adapter's copy of
        // @cloudflare/workers-types, which lags the generated runtime types) and
        // its own Env shape: the same objects, declared differently.
        type HandleArgs = Parameters<typeof handle>;
        return handle(manifest, app, request as HandleArgs[2], env as unknown as HandleArgs[3], ctx);
      },
    } satisfies ExportedHandler<Env>,
    SignalingServer: SignalingServer,
  };
}
