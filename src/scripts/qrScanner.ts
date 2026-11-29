// Camera-based QR code scanner.
// Uses the native BarcodeDetector API where available (Chrome/Edge/Android),
// and falls back to jsQR (lazy-loaded) everywhere else (Safari, Firefox).

type Detector = (video: HTMLVideoElement) => Promise<string | null>;

declare global {
    interface Window {
        BarcodeDetector?: {
            new (opts?: { formats: string[] }): {
                detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
            };
            getSupportedFormats?: () => Promise<string[]>;
        };
    }
}

async function createNativeDetector(): Promise<Detector | null> {
    const BD = window.BarcodeDetector;
    if (!BD) return null;
    try {
        if (BD.getSupportedFormats) {
            const formats = await BD.getSupportedFormats();
            if (!formats.includes('qr_code')) return null;
        }
        const detector = new BD({ formats: ['qr_code'] });
        return async (video) => {
            const codes = await detector.detect(video);
            return codes[0]?.rawValue ?? null;
        };
    } catch {
        return null;
    }
}

async function createJsQrDetector(): Promise<Detector> {
    const { default: jsQR } = await import('jsqr');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const MAX_DIM = 640; // downscale large camera frames for speed

    return async (video) => {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) return null;
        const scale = Math.min(1, MAX_DIM / Math.max(vw, vh));
        const w = Math.round(vw * scale);
        const h = Math.round(vh * scale);
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        ctx.drawImage(video, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
        return code?.data ?? null;
    };
}

export class QrScanner {
    private stream: MediaStream | null = null;
    private rafId: number | null = null;
    private running = false;
    private busy = false;

    constructor(private video: HTMLVideoElement) {}

    static isSupported(): boolean {
        return !!navigator.mediaDevices?.getUserMedia;
    }

    /**
     * Opens the camera and calls `onResult` for each decoded QR payload until
     * `onResult` returns true (meaning "accepted, stop scanning") or stop() is called.
     */
    async start(onResult: (text: string) => boolean): Promise<void> {
        if (this.running) return;
        if (!QrScanner.isSupported()) {
            throw new Error('Camera access is not available in this browser (a secure HTTPS connection is required).');
        }
        this.running = true;

        const [stream, detect] = await Promise.all([
            navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false,
            }),
            createNativeDetector().then((d) => d ?? createJsQrDetector()),
        ]).catch((err) => {
            this.running = false;
            throw err;
        });

        // stop() may have been called while we were waiting for permission
        if (!this.running) {
            stream.getTracks().forEach((t) => t.stop());
            return;
        }

        this.stream = stream;
        this.video.srcObject = stream;
        await this.video.play();

        const tick = async () => {
            if (!this.running) return;
            if (!this.busy && this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                this.busy = true;
                try {
                    const text = await detect(this.video);
                    if (text && this.running && onResult(text)) {
                        this.stop();
                        return;
                    }
                } catch (err) {
                    console.error('QR detection error', err);
                } finally {
                    this.busy = false;
                }
            }
            if (this.running) this.rafId = requestAnimationFrame(tick);
        };
        this.rafId = requestAnimationFrame(tick);
    }

    stop() {
        this.running = false;
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        this.stream?.getTracks().forEach((t) => t.stop());
        this.stream = null;
        this.video.pause();
        this.video.srcObject = null;
    }
}

/** Extracts a Quickshare room ID from a scanned QR payload, or null if it isn't one. */
export function extractRoomId(text: string): string | null {
    try {
        const url = new URL(text.trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        const room = url.searchParams.get('room');
        return room && room.length > 0 ? room : null;
    } catch {
        return null;
    }
}
