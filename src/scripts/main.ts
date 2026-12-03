import { QrScanner, extractRoomId } from './qrScanner';

/** Close code the server uses when a `?room=` link has no valid signature. */
const INVALID_ROOM_CLOSE_CODE = 4400;

type Peer = {
    id: string;
    name: string;
};

class PeerConnection {
    private pc: RTCPeerConnection;
    private dc: RTCDataChannel | null = null;
    private peerId: string;
    private sendSignal: (signal: any) => void;
    private onFileReceived: (blob: Blob, name: string) => void;

    constructor(peerId: string, sendSignal: (signal: any) => void, onFileReceived: (blob: Blob, name: string) => void) {
        this.peerId = peerId;
        this.sendSignal = sendSignal;
        this.onFileReceived = onFileReceived;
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
    }

    close() {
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

    private setupDataChannel(dc: RTCDataChannel) {
        this.dc = dc;
        this.dc.binaryType = 'arraybuffer';
        let incomingFile: { name: string; size: number; mime: string; chunks: ArrayBuffer[]; received: number } | null = null;

        dc.onmessage = (e) => {
            if (typeof e.data === 'string') {
                try {
                    const data = JSON.parse(e.data);
                    if (data.type === 'metadata') {
                        incomingFile = { ...data, chunks: [], received: 0 };
                    }
                } catch (err) {
                    console.error("Error parsing message", err);
                }
            } else {
                if (incomingFile) {
                    incomingFile.chunks.push(e.data);
                    incomingFile.received += e.data.byteLength;
                    if (incomingFile.received >= incomingFile.size) {
                        const blob = new Blob(incomingFile.chunks, { type: incomingFile.mime });
                        this.onFileReceived(blob, incomingFile.name);
                        incomingFile = null;
                    }
                }
            }
        };
    }

    async sendFile(file: File) {
        if (!this.dc || this.dc.readyState !== 'open') {
            this.dc = this.pc.createDataChannel('file-transfer');
            this.setupDataChannel(this.dc);

            const offer = await this.pc.createOffer();
            await this.pc.setLocalDescription(offer);
            this.sendSignal({ sdp: this.pc.localDescription });

            const onOpen = () => {
                this.transferFile(file);
                this.dc?.removeEventListener('open', onOpen);
            };
            this.dc.addEventListener('open', onOpen);
        } else {
            this.transferFile(file);
        }
    }

    private transferFile(file: File) {
        if (!this.dc || this.dc.readyState !== 'open') return;

        this.dc.send(JSON.stringify({
            type: 'metadata',
            name: file.name,
            size: file.size,
            mime: file.type
        }));

        const CHUNK_SIZE = 16384;
        const reader = new FileReader();
        let offset = 0;

        reader.onload = (e) => {
            if (this.dc && this.dc.readyState === 'open') {
                this.dc.send(e.target!.result as ArrayBuffer);
                offset += CHUNK_SIZE;
                if (offset < file.size) {
                    readSlice();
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

        readSlice();
    }
}

class QuickshareApp {
    private ws: WebSocket | null = null;
    private peers: Map<string, Peer> = new Map();
    private connections: Map<string, PeerConnection> = new Map();
    private roomId: string | null = null;
    private pingTimer: ReturnType<typeof setInterval> | null = null;

    constructor() {
        this.connect();
        this.setupModal();
        this.setupScanner();
        // Back/forward after a scanned room switch: follow the URL's room
        window.addEventListener('popstate', () => this.reconnect());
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
            setTimeout(() => this.connect(), 3000);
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
                const myNameEl = document.getElementById('my-name');
                if (myNameEl) myNameEl.textContent = `You are: ${data.name}`;
                if (data.roomId) {
                    this.roomId = data.roomId;
                    this.updateShareUrl();
                }
                data.peers.forEach((p: Peer) => this.addPeer(p));
                break;
            case 'peer-joined':
                this.addPeer(data.peer);
                break;
            case 'peer-left':
                this.removePeer(data.id);
                break;
            case 'signal':
                this.getOrCreateConnection(data.from).handleSignal(data.signal);
                break;
        }
    }

    private showNotice(text: string) {
        const notice = document.getElementById('notice');
        if (!notice) return;
        notice.textContent = text;
        notice.hidden = false;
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
        this.peers.set(peer.id, peer);
        this.render();
    }

    private removePeer(id: string) {
        this.peers.delete(id);
        this.connections.delete(id);
        this.render();
    }

    private getOrCreateConnection(peerId: string): PeerConnection {
        if (!this.connections.has(peerId)) {
            const conn = new PeerConnection(
                peerId,
                (signal) => this.ws?.send(JSON.stringify({ type: 'signal', to: peerId, signal })),
                (blob, name) => this.download(blob, name)
            );
            this.connections.set(peerId, conn);
        }
        return this.connections.get(peerId)!;
    }

    private render() {
        const container = document.getElementById('peers-container')!;
        if (!container) return;
        if (this.peers.size === 0) {
            container.innerHTML = '<p>Searching for peers...</p>';
            return;
        }
        container.innerHTML = '';
        this.peers.forEach(peer => {
            const card = document.createElement('div');
            card.className = 'peer-card';
            card.innerHTML = `
                <div class="peer-icon">📱</div>
                <div class="peer-name">${peer.name}</div>
                <input type="file" id="file-${peer.id}" style="display: none" />
                <button class="send-btn">Send File</button>
            `;
            card.querySelector('.send-btn')?.addEventListener('click', () => {
                (card.querySelector(`#file-${peer.id}`) as HTMLInputElement).click();
            });
            card.querySelector(`#file-${peer.id}`)?.addEventListener('change', (e) => {
                const file = (e.target as HTMLInputElement).files?.[0];
                if (file) {
                    this.getOrCreateConnection(peer.id).sendFile(file);
                }
            });
            container.appendChild(card);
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
