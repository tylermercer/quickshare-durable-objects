/**
 * Message-in-a-bottle animations: a bottle tossed out to sea when a file is
 * sent, and one washing ashore with a note when a file arrives.
 *
 * Everything here is decorative: elements are aria-hidden, ignore the
 * pointer, and remove themselves when done. With reduced motion turned on,
 * nothing plays (the peer card's status text already says what happened).
 */

const BOTTLE_SVG = `
<svg viewBox="0 0 32 64" width="24" height="48" aria-hidden="true">
  <rect x="11.5" y="1" width="9" height="9" rx="2" fill="#a0703c" />
  <rect x="11.5" y="3.5" width="9" height="1.4" fill="#7d5428" />
  <path d="M12 9 h8 v9 c0 4 8 6 8 14 v25 a5 5 0 0 1 -5 5 h-14 a5 5 0 0 1 -5 -5 v-25 c0 -8 8 -10 8 -14 z"
        fill="rgba(110, 196, 168, 0.55)" stroke="#2f7f6a" stroke-width="1.5" stroke-linejoin="round" />
  <g transform="rotate(-10 16 44)">
    <rect x="10" y="31" width="12" height="24" rx="2" fill="#f4e4b8" stroke="#c4a061" stroke-width="1" />
    <path d="M12.5 36 h7 M12.5 40 h7 M12.5 44 h5" stroke="#c4a061" stroke-width="1" stroke-linecap="round" />
  </g>
  <path d="M8 35 v18" stroke="#fff" stroke-opacity="0.7" stroke-width="2" stroke-linecap="round" />
</svg>`;

const prefersReducedMotion = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves when an animation ends, or is cancelled. */
const done = (anim: Animation) => anim.finished.catch(() => {});

function make(className: string, html = ''): HTMLElement {
    const el = document.createElement('div');
    el.className = className;
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = html;
    document.body.appendChild(el);
    return el;
}

function at(x: number, y: number, rotate = 0, scale = 1) {
    return `translate(${x}px, ${y}px) rotate(${rotate}deg) scale(${scale})`;
}

/* ---------- The sea ---------- */

/**
 * Two rolling wave bands along the bottom of the screen, behind and in front
 * of the bottles, so a floating bottle looks half under water. Shared by
 * every animation that's playing; it rises for the first and ebbs after the
 * last.
 */
let seaUsers = 0;
let sea: { back: HTMLElement; front: HTMLElement } | null = null;

function raiseSea() {
    seaUsers++;
    if (!sea) {
        const back = make('sea-layer sea-back', '<div class="sea-wave"></div>');
        const front = make('sea-layer sea-front', '<div class="sea-wave"></div>');
        for (const [layer, duration] of [[back, 7000], [front, 4500]] as const) {
            layer.firstElementChild!.animate(
                [{ transform: 'translateX(0)' }, { transform: 'translateX(-320px)' }],
                { duration, iterations: Infinity, direction: layer === back ? 'reverse' : 'normal' },
            );
        }
        sea = { back, front };
    }
    document.body.classList.add('sea-raised');
    const { back, front } = sea;
    // Force a style flush so the fade-in transition runs on new layers
    void front.offsetWidth;
    back.classList.add('raised');
    front.classList.add('raised');
}

function lowerSea() {
    seaUsers = Math.max(0, seaUsers - 1);
    if (seaUsers > 0 || !sea) return;
    const current = sea;
    document.body.classList.remove('sea-raised');
    current.back.classList.remove('raised');
    current.front.classList.remove('raised');
    setTimeout(() => {
        // Another animation may have raised it again in the meantime
        if (sea === current && seaUsers === 0) {
            current.back.remove();
            current.front.remove();
            sea = null;
        }
    }, 700);
}

/** Lifts the front wave briefly, like a swell rolling in. */
function surge(height: number, duration: number) {
    sea?.front.animate(
        [
            { transform: 'translateY(0)' },
            { transform: `translateY(${-height}px)`, offset: 0.4 },
            { transform: 'translateY(0)' },
        ],
        { duration, easing: 'ease-in-out' },
    );
}

/** The y coordinate of the water line, where a floating bottle sits. */
const waterline = () => window.innerHeight - 30;

/* ---------- Bits and pieces ---------- */

/** An endless gentle bob, applied to the bottle's inner SVG. */
function bob(bottle: HTMLElement) {
    return bottle.firstElementChild!.animate(
        [
            { transform: 'translateY(0) rotate(0deg)' },
            { transform: 'translateY(-4px) rotate(7deg)' },
            { transform: 'translateY(0) rotate(0deg)' },
            { transform: 'translateY(3px) rotate(-6deg)' },
            { transform: 'translateY(0) rotate(0deg)' },
        ],
        { duration: 1500, iterations: Infinity, easing: 'ease-in-out' },
    );
}

function splash(x: number, y: number) {
    const ring = make('bottle-splash-ring');
    ring.animate(
        [
            { transform: `translate(${x}px, ${y}px) scale(0.2, 0.1)`, opacity: 0.9 },
            { transform: `translate(${x}px, ${y}px) scale(2.4, 0.7)`, opacity: 0 },
        ],
        { duration: 750, easing: 'cubic-bezier(.2,.7,.4,1)' },
    ).finished.then(() => ring.remove(), () => ring.remove());

    for (let i = 0; i < 7; i++) {
        const drop = make('bottle-droplet');
        const spread = (i - 3) * 14 + (Math.random() - 0.5) * 10;
        const lift = 34 + Math.random() * 30;
        const frames: Keyframe[] = [];
        for (let s = 0; s <= 10; s++) {
            const t = s / 10;
            frames.push({
                transform: `translate(${x + spread * t}px, ${y - lift * 4 * t * (1 - t)}px) scale(${1 - t * 0.6})`,
                opacity: t < 0.7 ? 1 : (1 - t) / 0.3,
            });
        }
        drop.animate(frames, { duration: 560 + Math.random() * 160, easing: 'linear' })
            .finished.then(() => drop.remove(), () => drop.remove());
    }
}

function sparkle(x: number, y: number) {
    for (let i = 0; i < 6; i++) {
        const star = make('bottle-sparkle', '✦');
        const angle = (i / 6) * Math.PI * 2 + Math.random() * 0.5;
        const dist = 26 + Math.random() * 18;
        const dx = Math.cos(angle) * dist;
        const dy = Math.sin(angle) * dist * 0.7 - 10;
        star.animate(
            [
                { transform: `translate(${x}px, ${y}px) scale(0.2)`, opacity: 0 },
                { transform: `translate(${x + dx * 0.7}px, ${y + dy * 0.7}px) scale(1.1)`, opacity: 1, offset: 0.45 },
                { transform: `translate(${x + dx}px, ${y + dy}px) scale(0.4)`, opacity: 0 },
            ],
            { duration: 900, delay: i * 50, easing: 'ease-out', fill: 'backwards' },
        ).finished.then(() => star.remove(), () => star.remove());
    }
}

/* ---------- Sending ---------- */

/** How fast a sent bottle drifts off along the waterline. */
const DRIFT_PX_PER_MS = 0.25;

/**
 * Throws a bottle from `from` (the Send button) in an arc out to sea, where
 * it splashes down and drifts off the right side of the screen. (Received
 * bottles drift in from the left, so the sea always flows left to right.)
 */
export async function tossBottle(from: Element) {
    if (prefersReducedMotion()) return;
    const rect = from.getBoundingClientRect();
    const x0 = rect.left + rect.width / 2;
    const y0 = rect.top + rect.height / 2;
    const W = window.innerWidth;
    // Land somewhere between the button and the middle of the screen
    const x1 = Math.min(W - 40, Math.max(40, x0 + (W / 2 - x0) * 0.5 + (Math.random() - 0.5) * 120));
    const y1 = waterline();
    // y(t) = y0 + D·t − 4·arc·t(1−t). Pick arc so the bottle climbs `rise`
    // pixels above the button before falling, without leaving the screen.
    const D = y1 - y0;
    const rise = Math.min(90, Math.max(20, y0 - 24));
    const arc = (D + 2 * rise + 2 * Math.sqrt(rise * Math.max(0, D + rise))) / 4;
    const spin = 450; // ends lying on its side
    const scaleEnd = 0.85;

    raiseSea();
    const bottle = make('bottle', BOTTLE_SVG);
    try {
        const flight: Keyframe[] = [];
        const steps = 32;
        for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const x = x0 + (x1 - x0) * t;
            const y = y0 + (y1 - y0) * t - arc * 4 * t * (1 - t);
            flight.push({ transform: at(x, y, -25 + spin * t, 1 + (scaleEnd - 1) * t) });
        }
        await done(bottle.animate(flight, { duration: 950, easing: 'linear', fill: 'forwards' }));

        splash(x1, y1);
        surge(6, 700);
        const end = spin - 25;
        // Plunge under, pop back up
        await done(bottle.animate(
            [
                { transform: at(x1, y1, end, scaleEnd) },
                { transform: at(x1, y1 + 12, end + 8, scaleEnd), offset: 0.35 },
                { transform: at(x1, y1, end, scaleEnd) },
            ],
            { duration: 500, easing: 'ease-out', fill: 'forwards' },
        ));

        // Drift off the right edge on the waves, turning cork-first (lying at
        // 90°, as washAshore's bottle arrives). Same speed wherever it landed.
        const offscreenX = W + 40;
        const driftMs = Math.min(6000, Math.max(1500, (offscreenX - x1) / DRIFT_PX_PER_MS));
        bob(bottle);
        await done(bottle.animate(
            [
                { transform: at(x1, y1, end, scaleEnd) },
                { transform: at(offscreenX, y1, 450, scaleEnd) },
            ],
            { duration: driftMs, easing: 'cubic-bezier(.45,0,.75,1)', fill: 'forwards' },
        ));
    } finally {
        bottle.remove();
        lowerSea();
    }
}

/* ---------- Receiving ---------- */

/**
 * Floats a bottle in from the edge of the screen; a swell lands it on a
 * sandbar, and the note inside pops out with the file's name on it.
 */
export async function washAshore(fileName: string) {
    if (prefersReducedMotion()) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const restX = W / 2;
    const restY = H - 62;
    const floatY = waterline();
    const lying = 90; // cork pointing the way it's travelling

    raiseSea();
    const sandbar = make('bottle-sandbar');
    const bottle = make('bottle', BOTTLE_SVG);
    const note = make('bottle-note');
    const label = document.createElement('span');
    label.className = 'bottle-note-text';
    label.textContent = fileName; // a peer's file name: text only, never HTML
    note.append('📜 ', label);

    try {
        sandbar.animate(
            [
                { transform: `translate(${restX}px, ${H - 44}px) scale(0.3, 0)`, opacity: 0 },
                { transform: `translate(${restX}px, ${H - 44}px) scale(1, 1)`, opacity: 1 },
            ],
            { duration: 900, delay: 600, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
        );

        // Drift in from the left on the waves
        const bobbing = bob(bottle);
        await done(bottle.animate(
            [
                { transform: at(-40, floatY, lying) },
                { transform: at(restX - 70, floatY, lying) },
            ],
            { duration: 2400, easing: 'cubic-bezier(.25,.6,.35,1)', fill: 'forwards' },
        ));

        // A swell lifts it onto the sandbar
        surge(18, 1000);
        bobbing.cancel();
        await done(bottle.animate(
            [
                { transform: at(restX - 70, floatY, lying) },
                { transform: at(restX - 30, restY - 22, lying + 20), offset: 0.55 },
                { transform: at(restX, restY, lying + 8) },
            ],
            { duration: 750, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'forwards' },
        ));

        // Rock to rest
        await done(bottle.animate(
            [
                { transform: at(restX, restY, lying + 8) },
                { transform: at(restX, restY, lying - 4) },
                { transform: at(restX, restY, lying + 3) },
                { transform: at(restX, restY, lying) },
            ],
            { duration: 600, easing: 'ease-out', fill: 'forwards' },
        ));

        // The note pops out
        sparkle(restX + 14, restY);
        await done(note.animate(
            [
                { transform: `translate(${restX + 14}px, ${restY}px) translate(-50%, -50%) scale(0.2) rotate(-20deg)`, opacity: 0 },
                { transform: `translate(${restX}px, ${restY - 52}px) translate(-50%, -50%) scale(1) rotate(-2deg)`, opacity: 1 },
            ],
            { duration: 550, easing: 'cubic-bezier(.3,1.5,.5,1)', fill: 'forwards' },
        ));

        await wait(2200);

        const fadeOut = { duration: 600, easing: 'ease-in', fill: 'forwards' } as const;
        await Promise.all([
            done(note.animate([{ opacity: 1 }, { opacity: 0 }], fadeOut)),
            done(bottle.animate([{ opacity: 1 }, { opacity: 0 }], fadeOut)),
            done(sandbar.animate([{ opacity: 1 }, { opacity: 0 }], fadeOut)),
        ]);
    } finally {
        note.remove();
        bottle.remove();
        sandbar.remove();
        lowerSea();
    }
}
