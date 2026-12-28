import { QrScanner, extractRoomId } from './qrScanner';
import { tossBottle, washAshore } from './bottles';
import { isPrDeploy } from '@utils/env';

/** Close code the server uses when a `?room=` link has no valid signature. */
const INVALID_ROOM_CLOSE_CODE = 4400;
/** Close code the server uses when the room already holds as many devices as it allows. */
const ROOM_FULL_CLOSE_CODE = 4503;
/** Reconnect delays double after each failed attempt, between these bounds. */
const RECONNECT_BASE_MS = 3000;
const RECONNECT_MAX_MS = 60_000;

/**
 * On PR deploys, this device is listed as its own peer so a change can be
 * tried with one device. Sending to it goes through a WebRTC connection
 * looped back inside this tab: SELF_PEER_ID is the sending side (the card),
 * SELF_ECHO_ID the receiving side (it has no card). Neither is a real
 * signaling ID, which are UUIDs.
 */
const SELF_PEER_ID = 'self';
const SELF_ECHO_ID = 'self-echo';

type Peer = {
    id: string;
    name: string;
};

/** What a sender says about a file before the receiver agrees to take it. */
type FileOffer = {
    id: string;
    name: string;
    size: number;
    mime: string;
};

/**
 * Where an accepted file's bytes go. Small files are collected in memory and
 * downloaded at the end; large ones are written straight to a file the user
 * picked, so a big transfer can't exhaust the tab's memory.
 */
interface FileSink {
    write(chunk: ArrayBuffer): void;
    /** Finishes the file. Resolves to a Blob to download, or null if it's already saved. */
    close(): Promise<Blob | null>;
    abort(): void;
}

/** Largest file we'll hold in memory. Bigger files need showSaveFilePicker. */
const MAX_IN_MEMORY_BYTES = 500 * 1000 * 1000;

class MemorySink implements FileSink {
    private chunks: ArrayBuffer[] = [];
    constructor(private mime: string) {}
    write(chunk: ArrayBuffer) {
        this.chunks.push(chunk);
    }
    async close() {
        const blob = new Blob(this.chunks, { type: this.mime });
        this.chunks = [];
        return blob;
    }
    abort() {
        this.chunks = [];
    }
}

type WritableFileStream = {
    write(data: ArrayBuffer): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
};

declare global {
    interface Window {
        showSaveFilePicker?: (options?: { suggestedName?: string }) => Promise<{
            createWritable(): Promise<WritableFileStream>;
        }>;
    }
}

class DiskSink implements FileSink {
    /** Writes run one after another, in arrival order; a failed write fails close(). */
    private pending: Promise<void> = Promise.resolve();
    constructor(private writable: WritableFileStream) {}
    write(chunk: ArrayBuffer) {
        this.pending = this.pending.then(() => this.writable.write(chunk));
    }
    async close() {
        await this.pending;
        await this.writable.close();
        return null;
    }
    abort() {
        this.pending.catch(() => {}).finally(() => this.writable.abort().catch(() => {}));
    }
}

type PeerConnectionEvents = {
    /** Called on the receiver when the peer offers a file. Answer with respondToOffer(). */
    onOffer: (offer: FileOffer) => void;
    /** Called on the receiver when an accepted file has fully arrived and needs downloading. */
    onFileReceived: (blob: Blob, name: string) => void;
    /** Called on the receiver when an accepted file has arrived and been saved or handed to onFileReceived. */
    onReceiveComplete: (name: string) => void;
    /** Progress and outcome messages for transfers to and from this peer. */
    onStatus: (text: string) => void;
    /** Called once if the connection fails or never opens. It's unusable: start a new one. */
    onFailed: () => void;
};

const CHUNK_SIZE = 16384;
/** How long a new data channel has to open before we give up on the connection. */
const CONNECT_TIMEOUT_MS = 15_000;

/**
 * One WebRTC connection to one peer.
 *
 * Transfers are opt-in on the receiving side: the sender sends a
 * `file-offer` describing the file, and only streams its bytes after the
 * receiver answers `file-accept`. Binary data that arrives without an
 * accepted offer is dropped.
 */
class PeerConnection {
    private pc: RTCPeerConnection;
    private dc: RTCDataChannel | null = null;
    private sendSignal: (signal: any) => void;
    private events: PeerConnectionEvents;

    /** Files waiting to be offered, oldest first. Only one is offered at a time. */
    private outgoingQueue: File[] = [];
    /** The file we've offered (or are sending) and are waiting on. */
    private outgoing: { id: string; file: File; cancelled?: boolean } | null = null;

    /** An offer we've been sent but haven't answered yet. */
    private pendingOffer: FileOffer | null = null;
    /** The offer we accepted and are now receiving bytes for. */
    private incoming: (FileOffer & { sink: FileSink; received: number }) | null = null;

    /** Gives up on a data channel we opened that hasn't connected in time. */
    private connectTimer: ReturnType<typeof setTimeout> | undefined;
    /** Whether the current data channel has ever opened. */
    private channelOpened = false;
    private failed = false;

    constructor(sendSignal: (signal: any) => void, events: PeerConnectionEvents) {
        this.sendSignal = sendSignal;
        this.events = events;
        this.pc = new RTCPeerConnection({
            iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
        });

        this.pc.onicecandidate = (e) => {
            if (e.candidate) {
                this.sendSignal({ candidate: e.candidate });
            }
        };

        this.pc.ondatachannel = (e) => {
            this.setupDataChannel(e.channel);
        };

        this.pc.onconnectionstatechange = () => {
            if (this.pc.connectionState === 'failed') this.fail();
        };
    }

    close() {
        clearTimeout(this.connectTimer);
        this.dc?.close();
        this.pc.close();
    }

    async handleSignal(signal: any) {
        if (signal.sdp) {
            await this.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            if (signal.sdp.type === 'offer') {
                const answer = await this.pc.createAnswer();
                await this.pc.setLocalDescription(answer);
                this.sendSignal({ sdp: this.pc.localDescription });
            }
        } else if (signal.candidate) {
            try {
                await this.pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
            } catch (e) {
                console.error("Error adding ICE candidate", e);
            }
        }
    }

    /**
     * Answers the offer passed to onOffer. To accept, pass the sink its bytes
     * should go to; pass null to decline.
     */
    respondToOffer(offerId: string, sink: FileSink | null) {
        if (!this.pendingOffer || this.pendingOffer.id !== offerId) {
            sink?.abort();
            return;
        }
        const offer = this.pendingOffer;
        this.pendingOffer = null;
        const accept = sink !== null;
        if (sink && offer.size === 0) {
            this.finishIncoming({ ...offer, sink });
        } else if (sink) {
            this.incoming = { ...offer, sink, received: 0 };
            this.events.onStatus(`Receiving ${offer.name}…`);
        }
        this.sendControl({ type: accept ? 'file-accept' : 'file-decline', id: offer.id });
    }

    private sendControl(message: object) {
        if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(message));
    }

    private setupDataChannel(dc: RTCDataChannel) {
        this.dc = dc;
        this.dc.binaryType = 'arraybuffer';
        this.channelOpened = dc.readyState === 'open';

        if (dc.readyState === 'open') queueMicrotask(() => this.offerNext());
        dc.addEventListener('open', () => {
            this.channelOpened = true;
            clearTimeout(this.connectTimer);
            this.offerNext();
        });
        dc.addEventListener('close', () => {
            this.pendingOffer = null;
            this.incoming?.sink.abort();
            this.incoming = null;
            this.outgoing = null;
        });

        dc.onmessage = (e) => {
            if (typeof e.data === 'string') {
                let data: any;
                try {
                    data = JSON.parse(e.data);
                } catch (err) {
                    console.error("Error parsing message", err);
                    return;
                }
                this.handleControl(data);
            } else {
                this.handleChunk(e.data as ArrayBuffer);
            }
        };
    }

    private handleControl(data: any) {
        switch (data?.type) {
            case 'file-offer': {
                const offer = parseOffer(data);
                // One offer at a time: anything else while we're deciding or
                // receiving is refused rather than queued up on our screen.
                if (!offer || this.pendingOffer || this.incoming) {
                    if (typeof data.id === 'string') this.sendControl({ type: 'file-decline', id: data.id });
                    return;
                }
                this.pendingOffer = offer;
                this.events.onOffer(offer);
                break;
            }
            case 'file-accept':
                if (this.outgoing && data.id === this.outgoing.id) {
                    this.events.onStatus(`Sending ${this.outgoing.file.name}…`);
                    this.transferFile(this.outgoing.file);
                }
                break;
            case 'file-cancel':
                if (this.outgoing && data.id === this.outgoing.id) {
                    this.events.onStatus(`They stopped receiving ${this.outgoing.file.name}`);
                    this.outgoing.cancelled = true;
                    this.outgoing = null;
                    this.offerNext();
                }
                break;
            case 'file-decline':
                if (this.outgoing && data.id === this.outgoing.id) {
                    this.events.onStatus(`Declined: ${this.outgoing.file.name}`);
                    this.outgoing = null;
                    this.offerNext();
                }
                break;
        }
    }

    private handleChunk(chunk: ArrayBuffer) {
        // Bytes nobody agreed to receive are dropped.
        const incoming = this.incoming;
        if (!incoming) return;
        incoming.received += chunk.byteLength;
        if (incoming.received > incoming.size) {
            // The sender is sending more than it said it would: stop, and
            // drop everything else it sends for this file.
            this.incoming = null;
            incoming.sink.abort();
            this.sendControl({ type: 'file-cancel', id: incoming.id });
            this.events.onStatus(`Stopped ${incoming.name}: they sent more than its stated size`);
            return;
        }
        incoming.sink.write(chunk);
        if (incoming.received === incoming.size) {
            this.incoming = null;
            this.finishIncoming(incoming);
        }
    }

    private async finishIncoming(incoming: FileOffer & { sink: FileSink }) {
        try {
            const blob = await incoming.sink.close();
            this.events.onStatus(`Received ${incoming.name}`);
            if (blob) this.events.onFileReceived(blob, incoming.name);
            this.events.onReceiveComplete(incoming.name);
        } catch (err) {
            console.error('Failed to save received file', err);
            this.events.onStatus(`Couldn't save ${incoming.name}`);
        }
    }

    async sendFile(file: File) {
        this.outgoingQueue.push(file);
        if (this.dc && this.dc.readyState === 'open') {
            this.offerNext();
            return;
        }
        if (this.dc && this.dc.readyState === 'connecting') return; // offerNext() runs on open

        this.events.onStatus('Connecting...');
        clearTimeout(this.connectTimer);
        this.connectTimer = setTimeout(() => this.fail(), CONNECT_TIMEOUT_MS);
        try {
            this.setupDataChannel(this.pc.createDataChannel('file-transfer'));
            const offer = await this.pc.createOffer();
            await this.pc.setLocalDescription(offer);
            this.sendSignal({ sdp: this.pc.localDescription });
        } catch (err) {
            console.error('Could not start a connection', err);
            this.fail();
        }
    }

    /**
     * Gives up on this connection: drops the files waiting to go and tells
     * the app, which replaces it with a new one on the next send. The peer
     * may have gone, or the two devices can't reach each other.
     */
    private fail() {
        if (this.failed) return;
        this.failed = true;
        clearTimeout(this.connectTimer);
        const wasWaitingToSend = !this.channelOpened && (this.outgoing !== null || this.outgoingQueue.length > 0);
        this.outgoingQueue = [];
        this.outgoing = null;
        if (wasWaitingToSend) this.events.onStatus('Could not establish a connection to this device');
        this.events.onFailed();
    }

    /** Offers the next queued file, unless one is already offered or sending. */
    private offerNext() {
        if (this.outgoing || this.dc?.readyState !== 'open') return;
        const file = this.outgoingQueue.shift();
        if (!file) return;
        this.outgoing = { id: crypto.randomUUID(), file };
        this.events.onStatus(`Waiting for them to accept ${file.name}…`);
        this.sendControl({
            type: 'file-offer',
            id: this.outgoing.id,
            name: file.name,
            size: file.size,
            mime: file.type,
        });
    }

    private transferFile(file: File) {
        const transfer = this.outgoing;
        const reader = new FileReader();
        let offset = 0;

        const finish = () => {
            this.events.onStatus(`Sent ${file.name}`);
            this.outgoing = null;
            this.offerNext();
        };

        reader.onload = (e) => {
            if (transfer?.cancelled) return;
            if (this.dc && this.dc.readyState === 'open') {
                this.dc.send(e.target!.result as ArrayBuffer);
                offset += CHUNK_SIZE;
                if (offset < file.size) {
                    readSlice();
                } else {
                    finish();
                }
            }
        };

        const readSlice = () => {
            if (this.dc && this.dc.bufferedAmount > CHUNK_SIZE * 8) {
                setTimeout(readSlice, 100);
                return;
            }
            const slice = file.slice(offset, offset + CHUNK_SIZE);
            reader.readAsArrayBuffer(slice);
        };

        if (file.size === 0) {
            finish();
        } else {
            readSlice();
        }
    }
}

/** Checks the shape of a peer's file offer; returns null if it's malformed. */
function parseOffer(data: any): FileOffer | null {
    if (typeof data.id !== 'string' || data.id.length > 64) return null;
    if (typeof data.name !== 'string' || data.name.length === 0 || data.name.length > 255) return null;
    if (!Number.isSafeInteger(data.size) || data.size < 0) return null;
    const mime = typeof data.mime === 'string' && data.mime.length <= 255 ? data.mime : '';
    return { id: data.id, name: data.name, size: data.size, mime };
}

/** Desktop-style pointers, where dragging files onto the page makes sense. */
const canDropFiles = window.matchMedia('(hover: hover) and (pointer: fine)');

/** File extensions for clipboard types, used to name pasted files. */
const CLIPBOARD_EXTENSIONS: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'text/html': 'html',
    'text/plain': 'txt',
};

function clipboardFileName(mime: string): string {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const ext = CLIPBOARD_EXTENSIONS[mime] ?? mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '') ?? 'bin';
    return `${mime.startsWith('image/') ? 'Pasted image' : 'Pasted text'} ${stamp}.${ext || 'bin'}`;
}

/**
 * Reads the clipboard as a file: the first non-text item (an image, say) if
 * there is one, else its plain text. Resolves to null if it's empty. Must be
 * called from a user gesture; the browser may ask for permission.
 */
async function readClipboardFile(): Promise<File | null> {
    if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
            const type = item.types.find((t) => !t.startsWith('text/'));
            if (type) {
                const blob = await item.getType(type);
                return new File([blob], clipboardFileName(type), { type });
            }
        }
        for (const item of items) {
            if (item.types.includes('text/plain')) {
                const blob = await item.getType('text/plain');
                if (blob.size === 0) continue;
                return new File([blob], clipboardFileName('text/plain'), { type: 'text/plain' });
            }
        }
        return null;
    }
    // Browsers without clipboard.read() can usually still read text
    const text = await navigator.clipboard.readText();
    if (!text) return null;
    return new File([text], clipboardFileName('text/plain'), { type: 'text/plain' });
}

function formatBytes(bytes: number): string {
    const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1000 && unit < units.length - 1) {
        value /= 1000;
        unit++;
    }
    return unit === 0 ? `${bytes} bytes` : `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

class QuickshareApp {
    private ws: WebSocket | null = null;
    private peers: Map<string, Peer> = new Map();
    private connections: Map<string, PeerConnection> = new Map();
    private roomId: string | null = null;
    private pingTimer: ReturnType<typeof setInterval> | null = null;
    /** Connection attempts since the last successful welcome, for backoff. */
    private failedAttempts = 0;
    /** Peers the user blocked. Their signals are ignored and they aren't listed. */
    private blocked: Set<string> = new Set();
    /** Latest transfer status per peer, shown on their card. */
    private statuses: Map<string, string> = new Map();
    /** Incoming offers waiting for the user to answer, oldest first. */
    private offerPrompts: { peerId: string; offer: FileOffer }[] = [];

    constructor() {
        this.connect();
        this.setupModal();
        this.setupScanner();
        this.setupReceivePrompt();
        // Back/forward after a scanned room switch: follow the URL's room
        window.addEventListener('popstate', () => this.reconnect());
        // A file dropped beside a peer card would otherwise open in this tab
        for (const type of ['dragover', 'drop'] as const) {
            window.addEventListener(type, (e) => {
                if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
            });
        }
    }

    private connect() {
        this.stopPingTimer();
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const urlParams = new URLSearchParams(window.location.search);
        const roomParam = urlParams.get('room');
        const wsUrl = `${protocol}//${window.location.host}/api/signaling${roomParam ? `?room=${encodeURIComponent(roomParam)}` : ''}`;
        this.ws = new WebSocket(wsUrl);
        this.ws.onopen = () => this.startPingTimer();
        this.ws.onmessage = (e) => this.handleMessage(JSON.parse(e.data));
        const ws = this.ws;
        ws.onclose = (e) => {
            this.stopPingTimer();
            // Only auto-reconnect if this socket is still the current one
            // (joinRoom() replaces it deliberately).
            if (this.ws !== ws) return;
            if (e.code === INVALID_ROOM_CLOSE_CODE) {
                // The room link wasn't issued by this server (or is from
                // before room links were signed): fall back to the local room.
                const url = new URL(window.location.href);
                url.searchParams.delete('room');
                history.replaceState(null, '', url);
                this.showNotice("That room link isn't valid, so you've joined the room for your own network instead.");
                this.connect();
                return;
            }
            if (e.code === ROOM_FULL_CLOSE_CODE) {
                this.showNotice('This room is full. Quickshare will keep trying to join.', 'until-connected');
            }
            // Back off so a server that's refusing us (rate limits, a full
            // room) isn't hammered by every open tab.
            const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.failedAttempts);
            this.failedAttempts++;
            setTimeout(() => {
                if (this.ws === ws) this.connect();
            }, delay);
        };
        this.ws.onerror = () => {
            this.stopPingTimer();
        };
    }

    private startPingTimer() {
        this.stopPingTimer();
        this.pingTimer = setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({ type: 'ping' }));
            }
        }, 3000);
    }

    private stopPingTimer() {
        if (this.pingTimer !== null) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
    }

    private handleMessage(data: any) {
        switch (data.type) {
            case 'pong':
                break;
            case 'welcome':
                this.failedAttempts = 0;
                this.hideNotice('until-connected');
                const myNameEl = document.getElementById('my-name');
                if (myNameEl) myNameEl.textContent = `You are: ${data.name}`;
                if (data.roomId) {
                    this.roomId = data.roomId;
                    this.updateShareUrl();
                }
                // After a reconnect, forget devices that left while we were
                // disconnected: we missed their peer-left, and signals to
                // them would go nowhere.
                const present = new Set<string>(data.peers.map((p: Peer) => p.id));
                const known = new Set([...this.peers.keys(), ...this.connections.keys()]);
                for (const id of known) {
                    if (id !== SELF_PEER_ID && id !== SELF_ECHO_ID && !present.has(id)) this.removePeer(id);
                }
                if (isPrDeploy) this.addPeer({ id: SELF_PEER_ID, name: `${data.name} (this device)` });
                data.peers.forEach((p: Peer) => this.addPeer(p));
                break;
            case 'peer-joined':
                this.addPeer(data.peer);
                break;
            case 'peer-left':
                this.removePeer(data.id);
                break;
            case 'signal':
                if (this.blocked.has(data.from)) break;
                this.getOrCreateConnection(data.from).handleSignal(data.signal);
                break;
        }
    }

    /**
     * Shows a message above the peer list. 'until-connected' notices go away
     * on the next successful connection; 'sticky' ones stay.
     */
    private showNotice(text: string, kind: 'sticky' | 'until-connected' = 'sticky') {
        const notice = document.getElementById('notice');
        if (!notice) return;
        notice.textContent = text;
        notice.dataset.kind = kind;
        notice.hidden = false;
    }

    private hideNotice(kind: 'sticky' | 'until-connected') {
        const notice = document.getElementById('notice');
        if (notice && notice.dataset.kind === kind) notice.hidden = true;
    }

    private updateShareUrl() {
        if (!this.roomId) return;
        const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(this.roomId)}`;
        const qrElem = document.getElementById('qr-code-element') as HTMLElement & { contents?: string };
        if (qrElem) {
            qrElem.setAttribute('contents', shareUrl);
            qrElem.contents = shareUrl;
        }
    }

    private setupModal() {
        const modal = document.getElementById('qr-modal');
        const shareBtn = document.getElementById('share-qr-btn');
        const closeBtn = document.getElementById('modal-close-btn');
        const copyBtn = document.getElementById('copy-link-btn');

        shareBtn?.addEventListener('click', () => {
            modal?.classList.add('open');
        });

        closeBtn?.addEventListener('click', () => {
            modal?.classList.remove('open');
        });

        modal?.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.classList.remove('open');
            }
        });

        copyBtn?.addEventListener('click', async () => {
            if (!this.roomId) return;
            const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(this.roomId)}`;
            try {
                await navigator.clipboard.writeText(shareUrl);
                const origText = copyBtn.textContent;
                copyBtn.textContent = 'Copied!';
                setTimeout(() => {
                    if (copyBtn) copyBtn.textContent = origText;
                }, 2000);
            } catch (err) {
                console.error('Failed to copy link:', err);
            }
        });
    }

    private setupScanner() {
        const modal = document.getElementById('scan-modal');
        const scanBtn = document.getElementById('scan-qr-btn');
        const closeBtn = document.getElementById('scan-close-btn');
        const video = document.getElementById('scan-video') as HTMLVideoElement | null;
        const status = document.getElementById('scan-status');
        if (!modal || !scanBtn || !video || !status) return;

        const scanner = new QrScanner(video);
        const defaultStatus = status.textContent ?? '';
        const setStatus = (text: string, isError = false) => {
            status.textContent = text;
            status.classList.toggle('error', isError);
        };

        const close = () => {
            scanner.stop();
            modal.classList.remove('open');
        };

        scanBtn.addEventListener('click', async () => {
            setStatus(defaultStatus);
            modal.classList.add('open');
            try {
                await scanner.start((text) => {
                    const roomId = extractRoomId(text);
                    let sameOrigin = false;
                    try {
                        sameOrigin = new URL(text.trim()).origin === window.location.origin;
                    } catch { /* not a URL */ }

                    if (!roomId) {
                        setStatus("That QR code isn't a Quickshare room link.", true);
                        return false;
                    }
                    if (!sameOrigin) {
                        setStatus('That QR code is for a different Quickshare site.', true);
                        return false;
                    }
                    close();
                    this.joinRoom(roomId);
                    return true;
                });
            } catch (err: any) {
                console.error('Failed to start QR scanner:', err);
                const message = err?.name === 'NotAllowedError'
                    ? 'Camera permission was denied. Allow camera access to scan QR codes.'
                    : err?.name === 'NotFoundError'
                        ? 'No camera was found on this device.'
                        : err?.message || 'Could not start the camera.';
                setStatus(message, true);
            }
        });

        closeBtn?.addEventListener('click', close);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) close();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.classList.contains('open')) close();
        });
        // Release the camera if the user switches away from the tab
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && modal.classList.contains('open')) close();
        });
    }

    /** Switches to a different room without reloading the page. */
    private joinRoom(roomId: string) {
        if (roomId === this.roomId) return;

        const url = new URL(window.location.href);
        url.searchParams.set('room', roomId);
        history.pushState(null, '', url);
        this.reconnect();
    }

    /** Drops all peers and reconnects using the room in the current URL. */
    private reconnect() {
        this.connections.forEach((conn) => conn.close());
        this.connections.clear();
        this.peers.clear();
        this.statuses.clear();
        this.offerPrompts = [];
        this.showNextOffer();
        this.roomId = null;
        this.render();

        const myNameEl = document.getElementById('my-name');
        if (myNameEl) myNameEl.textContent = 'Joining room...';

        const oldWs = this.ws;
        this.ws = null; // prevents the old socket's onclose from reconnecting
        oldWs?.close();
        this.connect();
    }

    private addPeer(peer: Peer) {
        if (this.blocked.has(peer.id)) return;
        this.peers.set(peer.id, peer);
        this.render();
    }

    private removePeer(id: string) {
        if (id === SELF_ECHO_ID) id = SELF_PEER_ID;
        if (id === SELF_PEER_ID) {
            this.connections.get(SELF_ECHO_ID)?.close();
            this.connections.delete(SELF_ECHO_ID);
            this.dropOffersFrom(SELF_ECHO_ID);
        }
        this.peers.delete(id);
        this.statuses.delete(id);
        this.connections.get(id)?.close();
        this.connections.delete(id);
        this.dropOffersFrom(id);
        this.render();
    }

    /** Hides a peer and refuses anything further from them, until they rejoin under a new ID. */
    private blockPeer(id: string) {
        this.blocked.add(id);
        this.removePeer(id);
    }

    private getOrCreateConnection(peerId: string): PeerConnection {
        let conn = this.connections.get(peerId);
        if (conn) return conn;
        if (peerId === SELF_PEER_ID || peerId === SELF_ECHO_ID) {
            this.createLoopback();
            return this.connections.get(peerId)!;
        }
        conn = this.createConnection(peerId, (signal) =>
            this.ws?.send(JSON.stringify({ type: 'signal', to: peerId, signal }))
        );
        this.connections.set(peerId, conn);
        return conn;
    }

    /**
     * A connection whose events land on `peerId`'s card and prompts. Status
     * goes to `statusPeerId`, which is the same peer except on the loopback.
     */
    private createConnection(
        peerId: string,
        sendSignal: (signal: any) => void,
        statusPeerId = peerId
    ): PeerConnection {
        const conn: PeerConnection = new PeerConnection(sendSignal, {
            onOffer: (offer) => {
                this.offerPrompts.push({ peerId, offer });
                if (this.offerPrompts.length === 1) this.showNextOffer();
            },
            onFileReceived: (blob, name) => this.download(blob, name),
            onReceiveComplete: (name) => void washAshore(name),
            onStatus: (text) => {
                this.statuses.set(statusPeerId, text);
                this.render();
            },
            onFailed: () => {
                // Unless it's already been replaced, drop it so the next
                // send starts a fresh connection.
                if (this.connections.get(peerId) !== conn) return;
                const ids = peerId === SELF_PEER_ID || peerId === SELF_ECHO_ID ? [SELF_PEER_ID, SELF_ECHO_ID] : [peerId];
                for (const id of ids) {
                    this.connections.get(id)?.close();
                    this.connections.delete(id);
                    this.dropOffersFrom(id);
                }
            },
        });
        return conn;
    }

    /** Connects the two ends of the PR-deploy loopback straight to each other. */
    private createLoopback() {
        // Hand each side's signals to the other in order, one at a time: an
        // ICE candidate must not be added before the description it follows.
        const relay = (to: string) => {
            let queue = Promise.resolve();
            return (signal: any) => {
                queue = queue
                    .then(() => this.connections.get(to)?.handleSignal(signal))
                    .catch((err) => console.error('Loopback signaling failed', err));
            };
        };
        this.connections.set(SELF_PEER_ID, this.createConnection(SELF_PEER_ID, relay(SELF_ECHO_ID)));
        this.connections.set(
            SELF_ECHO_ID,
            this.createConnection(SELF_ECHO_ID, relay(SELF_PEER_ID), SELF_PEER_ID)
        );
    }

    private setupReceivePrompt() {
        const answer = (sink: FileSink | null, block = false) => {
            const prompt = this.offerPrompts.shift();
            if (!prompt) {
                sink?.abort();
                return;
            }
            this.connections.get(prompt.peerId)?.respondToOffer(prompt.offer.id, sink);
            if (block) this.blockPeer(prompt.peerId);
            this.showNextOffer();
        };
        document.getElementById('receive-accept-btn')?.addEventListener('click', async () => {
            const prompt = this.offerPrompts[0];
            if (!prompt) return;
            const { offer } = prompt;
            if (offer.size <= MAX_IN_MEMORY_BYTES) {
                answer(new MemorySink(offer.mime));
                return;
            }
            if (!window.showSaveFilePicker) return; // Accept is disabled in this case
            try {
                const handle = await window.showSaveFilePicker({ suggestedName: offer.name });
                const sink = new DiskSink(await handle.createWritable());
                // Only answer if the user is still looking at this same offer
                if (this.offerPrompts[0] === prompt) answer(sink);
                else sink.abort();
            } catch (err: any) {
                // Cancelling the save dialog leaves the prompt open to try again
                if (err?.name !== 'AbortError') console.error('Could not open a file to save to', err);
            }
        });
        document.getElementById('receive-decline-btn')?.addEventListener('click', () => answer(null));
        document.getElementById('receive-block-btn')?.addEventListener('click', () => answer(null, true));
    }

    /** Shows the oldest unanswered offer, or hides the prompt if there are none. */
    private showNextOffer() {
        const modal = document.getElementById('receive-modal');
        if (!modal) return;
        const prompt = this.offerPrompts[0];
        if (!prompt) {
            modal.classList.remove('open');
            return;
        }
        const senderId = prompt.peerId === SELF_ECHO_ID ? SELF_PEER_ID : prompt.peerId;
        const senderName = this.peers.get(senderId)?.name ?? 'A nearby device';
        document.getElementById('receive-sender')!.textContent = senderName;
        document.getElementById('receive-file-name')!.textContent = prompt.offer.name;
        document.getElementById('receive-file-size')!.textContent = formatBytes(prompt.offer.size);

        const tooBig = prompt.offer.size > MAX_IN_MEMORY_BYTES;
        const canStream = typeof window.showSaveFilePicker === 'function';
        const acceptBtn = document.getElementById('receive-accept-btn') as HTMLButtonElement;
        const limitEl = document.getElementById('receive-limit')!;
        acceptBtn.disabled = tooBig && !canStream;
        acceptBtn.textContent = tooBig && canStream ? 'Accept and choose where to save' : 'Accept';
        limitEl.hidden = !(tooBig && !canStream);
        limitEl.textContent = `This browser can only receive files up to ${formatBytes(MAX_IN_MEMORY_BYTES)}. Try Chrome or Edge on a computer for larger files.`;
        modal.classList.add('open');
        (document.getElementById('receive-decline-btn') as HTMLButtonElement | null)?.focus();
    }

    /** Forgets unanswered offers from a peer that left or was blocked. */
    private dropOffersFrom(peerId: string) {
        const wasShowing = this.offerPrompts[0]?.peerId === peerId;
        this.offerPrompts = this.offerPrompts.filter((p) => p.peerId !== peerId);
        if (wasShowing) this.showNextOffer();
    }

    private render() {
        const container = document.getElementById('peers-container');
        if (!container) return;
        if (this.peers.size === 0) {
            const p = document.createElement('p');
            p.textContent = 'Searching for peers...';
            container.replaceChildren(p);
            return;
        }
        // Peer names come from the server and statuses include file names
        // from peers: build the cards with textContent, never innerHTML.
        const cards = Array.from(this.peers.values()).map((peer) => {
            const card = document.createElement('div');
            card.className = 'peer-card';
            card.dataset.peerId = peer.id;

            const icon = document.createElement('div');
            icon.className = 'peer-icon';
            icon.textContent = '📱';

            const name = document.createElement('div');
            name.className = 'peer-name';
            name.textContent = peer.name;

            const input = document.createElement('input');
            input.type = 'file';
            input.multiple = true;
            input.hidden = true;
            input.addEventListener('change', () => {
                this.sendFiles(peer.id, Array.from(input.files ?? []));
                input.value = '';
            });

            const sendBtn = document.createElement('button');
            sendBtn.className = 'send-btn';
            sendBtn.textContent = 'Send File';
            sendBtn.addEventListener('click', () => input.click());

            const pasteBtn = document.createElement('button');
            pasteBtn.className = 'paste-btn';
            pasteBtn.textContent = 'Paste';
            pasteBtn.title = 'Send what you copied';
            pasteBtn.addEventListener('click', () => void this.sendClipboard(peer.id));

            const actions = document.createElement('div');
            actions.className = 'peer-actions';
            actions.append(sendBtn, pasteBtn);

            for (const el of [icon, name, input, actions]) card.appendChild(el);

            if (canDropFiles.matches) {
                const hint = document.createElement('div');
                hint.className = 'drop-hint';
                hint.textContent = 'or drop files here';
                card.appendChild(hint);
                this.makeDropTarget(card, peer.id);
            }

            const status = this.statuses.get(peer.id);
            if (status) {
                const statusEl = document.createElement('div');
                statusEl.className = 'peer-status';
                statusEl.textContent = status;
                card.appendChild(statusEl);
            }
            return card;
        });
        container.replaceChildren(...cards);
    }

    /** Sends files to a peer, throwing a bottle from its card's Send button. */
    private sendFiles(peerId: string, files: File[]) {
        if (files.length === 0) return;
        // Look the button up now: the card may have been re-rendered since the
        // user acted (the clipboard read is async). Before sendFile, which can
        // re-render again and detach it.
        const card = document.querySelector(`.peer-card[data-peer-id="${CSS.escape(peerId)}"]`);
        const sendBtn = card?.querySelector('.send-btn');
        if (sendBtn) void tossBottle(sendBtn);
        const conn = this.getOrCreateConnection(peerId);
        for (const file of files) conn.sendFile(file);
    }

    /** Reads the clipboard (an image, other file data, or text) and sends it as a file. */
    private async sendClipboard(peerId: string) {
        const setStatus = (text: string) => {
            this.statuses.set(peerId, text);
            this.render();
        };
        let file: File | null;
        try {
            file = await readClipboardFile();
        } catch (err: any) {
            console.error('Could not read the clipboard', err);
            setStatus(
                err?.name === 'NotAllowedError'
                    ? 'Clipboard access was blocked'
                    : "Couldn't read the clipboard"
            );
            return;
        }
        if (!file) {
            setStatus('Nothing to paste: copy some text or an image first');
            return;
        }
        if (!this.peers.has(peerId)) return; // left while we were reading
        this.sendFiles(peerId, [file]);
    }

    /** Lets files be dragged onto a peer's card to send them. */
    private makeDropTarget(card: HTMLElement, peerId: string) {
        const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
        // dragenter/dragleave also fire for the card's children, so count them
        let depth = 0;
        card.addEventListener('dragenter', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            depth++;
            card.classList.add('drag-over');
        });
        card.addEventListener('dragover', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer!.dropEffect = 'copy';
        });
        card.addEventListener('dragleave', () => {
            depth = Math.max(0, depth - 1);
            if (depth === 0) card.classList.remove('drag-over');
        });
        card.addEventListener('drop', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            depth = 0;
            card.classList.remove('drag-over');
            this.sendFiles(peerId, Array.from(e.dataTransfer?.files ?? []));
        });
    }

    private download(blob: Blob, name: string) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

new QuickshareApp();

// Offline support for the static app shell. Only in production builds: the
// service worker (with its precache manifest) is generated at build time.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
            console.error('Service worker registration failed:', err);
        });
    });
}
