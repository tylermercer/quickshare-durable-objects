# Quickshare

Quickshare is a serverless, peer-to-peer (P2P) file sharing web application built with Astro and Cloudflare Workers. It enables instant local file transfers directly between browsers using WebRTC, with WebSockets and Cloudflare Durable Objects handling peer discovery and signaling.

## Features

- **Direct P2P File Transfer**: Uses WebRTC DataChannels for fast, private, direct browser-to-browser transfers without routing files through a central storage server.
- **Automatic Local Grouping**: Peers connected from the same IP address or subnet (IPv4 addresses or IPv6 `/64` prefixes) are automatically placed in the same room.
- **Room Sharing via QR Code & Link**: Generate QR codes or shareable links with a `?room=` parameter to invite devices on different networks into the same transfer room. Room tokens are signed by the server (see [Room secret](#room-secret)), so they can't be guessed from an IP address or made up, and they don't reveal the IP behind them.
- **Built-in QR Code Scanning**: Tap *Scan QR Code* to join another device's room with your camera, without leaving the page. Uses the native `BarcodeDetector` API when available and falls back to [jsQR](https://github.com/cozmo/jsQR) (lazy-loaded) on Safari/Firefox.
- **Nautical Peer Names**: Each connected client is assigned a fun, memorable nautical moniker (e.g., *Swift Schooner*, *Nimble Kayak*).
- **Edge-Powered Signaling**: Powered by Cloudflare Durable Objects (`SignalingServer`) for low-latency WebSocket signaling and state management at Cloudflare's edge.

## Limits

To keep one client from flooding a room or running up the Durable Object bill:

- **Connections**: 60 new signaling connections per minute per IP group (IPv4 address or IPv6 `/64`), per Cloudflare location, via the `SIGNALING_CONNECT_LIMITER` rate-limit binding. Clients back off exponentially (3 s up to 60 s) after failed connections.
- **Room size**: 32 devices per room.
- **Messages**: 16 KB each, and a burst of 60 then 20 per second per socket (pings don't count). Only well-formed `signal` messages to another peer are relayed.
- **Files**: received only after the user accepts. Up to 500 MB in memory; larger files stream to disk where the browser supports `showSaveFilePicker`.

## Tech Stack

- **Framework**: [Astro](https://astro.build) (SSR mode)
- **Deployment & Edge Compute**: [Cloudflare Workers](https://workers.cloudflare.com/) & [Durable Objects](https://developers.cloudflare.com/durable-objects/)
- **Adapter**: `@astrojs/cloudflare`
- **Networking**: WebRTC DataChannels & WebSockets
- **Package Manager**: `pnpm`
- **UI Components & Utilities**: `@wundero/qr-code` web components for QR code rendering

## Project Structure

```text
├── src/
│   ├── lib/
│   │   └── SignalingServer.ts   # Cloudflare Durable Object for WebSocket signaling
│   ├── pages/
│   │   └── index.astro          # Main Quickshare web interface
│   ├── scripts/
│   │   ├── main.ts              # Client-side WebRTC and WebSocket logic
│   │   └── qrScanner.ts         # Camera QR scanner (BarcodeDetector + jsQR fallback)
│   └── worker-entry.ts          # Custom Cloudflare Worker entrypoint routing requests & DOs
├── public/                      # Static assets (including QR code scripts)
├── astro.config.mjs             # Astro configuration with Cloudflare adapter
└── wrangler.jsonc               # Cloudflare Wrangler configuration
```

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v24, as in `.nvmrc`)
- [pnpm](https://pnpm.io/) package manager

### Installation

1. Clone the repository and install dependencies:

   ```bash
   pnpm install
   ```

2. Start the local development server:

   ```bash
   pnpm dev
   ```

### A dev address of its own

`pnpm dev` prints an address like `http://quickshare.localhost:4321/` as well as `localhost`. Browsers send any `*.localhost` name to your machine, and keep each name's cookies and storage separate, so this site's don't mix with those of other projects you run on the same port.

### Room secret

The Worker signs room tokens with the `ROOM_SECRET` secret and refuses signaling connections without it. For local development with `wrangler dev`, copy `example.dev.vars` to `.dev.vars`.

For deployed Workers, set it once for production and once for the Previews base configuration (new PR Previews copy it when they're created):

```bash
openssl rand -base64 32 | npx wrangler secret put ROOM_SECRET
openssl rand -base64 32 | npx wrangler preview base-config secret put ROOM_SECRET
```

Changing the secret invalidates every room link and QR code already shared.

### Building for Production

To build the application for deployment to Cloudflare Workers:

```bash
pnpm build
```

To preview the production build locally:

```bash
pnpm preview
```

## Deployment

Deployments are managed with [Wrangler](https://developers.cloudflare.com/workers/wrangler/).

To deploy manually from your local environment:

```bash
npx wrangler deploy
```

### GitHub Actions CI/CD

Two GitHub Actions workflows deploy the site:
- `.github/workflows/prod.yml` type checks, tests, builds and deploys each push to `main` to Cloudflare Workers.
- `.github/workflows/pr-deploy.yml` deploys each pull request as a Workers Preview and comments its URL on the PR.

Required GitHub repository secrets for automated deployment:
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`

The Worker's own `ROOM_SECRET` lives in Cloudflare, not GitHub: see [Room secret](#room-secret).

## License

MIT
