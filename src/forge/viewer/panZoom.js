/**
 * Zoom and pan for a diagram inside a box. Shared by the full-screen pop-up (fullscreen.js) and the
 * diagram on the page (inlineView.js).
 */

/** One zoom step (buttons and + / - keys). */
export const STEP = 1.25;
const MAX_SCALE = 8;
const PAN_KEY_STEP = 60;
// A press that moves less than this is a click, not a drag.
const TAP_SLOP = 5;

/** Natural (100%) size of the mounted diagram in CSS px. */
export function naturalSize(diagram) {
    if (diagram.svg) {
        const vb = diagram.svg.viewBox?.baseVal;
        if (vb && vb.width > 0 && vb.height > 0) {
            return { width: vb.width, height: vb.height };
        }
        const w = parseFloat(diagram.svg.getAttribute('width'));
        const h = parseFloat(diagram.svg.getAttribute('height'));
        if (w > 0 && h > 0) {
            return { width: w, height: h };
        }
        const box = diagram.svg.getBoundingClientRect();
        return { width: box.width || 800, height: box.height || 600 };
    }
    return { width: diagram.img.naturalWidth || 800, height: diagram.img.naturalHeight || 600 };
}

/**
 * Zoom = resize the SVG element itself (width/height in px), so the browser re-renders
 * the vectors at the real size and they stay crisp. Pan = translate() on the stage only.
 * A CSS scale() would let Chrome reuse a rasterized layer and blur it mid-zoom.
 *
 * @param {{
 *   viewport: HTMLElement, stage: HTMLElement,
 *   diagram: { svg: SVGSVGElement|null, img: HTMLImageElement|null },
 *   readout?: HTMLElement|null,
 *   padding?: number,
 *   insets?: { top?: number, right?: number, bottom?: number, left?: number },
 *   keepOwnMaxWidth?: boolean,
 *   maxFitWidth?: number,
 *   onChange?: (state: {
 *     scale: number, fitMode: boolean,
 *     visible: { x: number, y: number, width: number, height: number },
 *     natural: { width: number, height: number },
 *   }) => void,
 * }} options
 *   `padding` is the space kept around the diagram when it is fitted; `insets` overrides it per side
 *   (the page view keeps the top clear for its bar). `keepOwnMaxWidth` fits the
 *   diagram no wider than its own max-width (Mermaid caps an SVG at its natural width), so "fitted"
 *   on the page looks exactly as the page has always shown it. `maxFitWidth` (CSS px): fit no wider
 *   than this (the macro's size setting, e.g. Medium = 400px). `onChange` also gets the part of the
 *   diagram on screen (`visible`) and its whole size (`natural`), both in the diagram's own units.
 */
export function createZoomController({ viewport, stage, diagram, readout = null, padding = 24, insets = {}, keepOwnMaxWidth = false, maxFitWidth = Infinity, onChange }) {
    const pad = { top: padding, right: padding, bottom: padding, left: padding, ...insets };
    let target;
    let natural;
    let fitCap = Infinity;
    let ownCap = Infinity;
    let fitWidth = maxFitWidth;
    const state = { scale: 1, x: 0, y: 0, fitMode: true };
    let frame = 0;

    function attach(next) {
        target = next.svg || next.img;
        natural = naturalSize(next);
        const ownMaxWidth = parseFloat(target.style.maxWidth);
        ownCap = keepOwnMaxWidth && ownMaxWidth > 0 ? ownMaxWidth / natural.width : Infinity;
        fitCap = Math.min(ownCap, fitWidth / natural.width);
        // The page viewer styles the SVG as width:100%/height:auto, and Mermaid adds an
        // inline max-width. Here the element must be free to grow past its natural size.
        target.style.maxWidth = 'none';
        target.style.maxHeight = 'none';
    }
    attach(diagram);

    function fitScale() {
        const w = viewport.clientWidth - pad.left - pad.right;
        const h = viewport.clientHeight - pad.top - pad.bottom;
        return Math.max(Math.min(w / natural.width, h / natural.height, fitCap), 0.01);
    }

    function limits() {
        const fit = fitScale();
        return { min: Math.min(0.1, fit / 2), max: Math.max(MAX_SCALE, fit) };
    }

    function render() {
        frame = 0;
        target.style.width = `${natural.width * state.scale}px`;
        target.style.height = `${natural.height * state.scale}px`;
        stage.style.transform = `translate(${state.x}px, ${state.y}px)`;
        if (readout) {
            readout.textContent = `${Math.round(state.scale * 100)}%`;
        }
        onChange?.({
            scale: state.scale,
            fitMode: state.fitMode,
            visible: {
                x: -state.x / state.scale,
                y: -state.y / state.scale,
                width: viewport.clientWidth / state.scale,
                height: viewport.clientHeight / state.scale,
            },
            natural,
        });
    }

    function schedule() {
        if (!frame) {
            frame = requestAnimationFrame(render);
        }
    }

    function center() {
        return { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
    }

    /** Zoom to `next`, keeping the diagram point under (cx, cy) fixed on screen. */
    function zoomTo(next, cx, cy) {
        const { min, max } = limits();
        const scale = Math.min(max, Math.max(min, next));
        const px = (cx - state.x) / state.scale;
        const py = (cy - state.y) / state.scale;
        state.x = cx - px * scale;
        state.y = cy - py * scale;
        state.scale = scale;
        state.fitMode = false;
        schedule();
    }

    function zoomBy(factor, point = center()) {
        zoomTo(state.scale * factor, point.x, point.y);
    }

    function fit() {
        const { min, max } = limits();
        const scale = Math.min(max, Math.max(min, fitScale()));
        state.scale = scale;
        state.x = pad.left + (viewport.clientWidth - pad.left - pad.right - natural.width * scale) / 2;
        state.y = pad.top + (viewport.clientHeight - pad.top - pad.bottom - natural.height * scale) / 2;
        state.fitMode = true;
        schedule();
    }

    function reset() {
        const c = center();
        zoomTo(1, c.x, c.y);
    }

    function panBy(dx, dy) {
        state.x += dx;
        state.y += dy;
        state.fitMode = false;
        schedule();
    }

    /** Moves the diagram (same zoom) so its point (x, y), in its own units, is in the middle of the view. */
    function centerOn(x, y) {
        state.x = viewport.clientWidth / 2 - x * state.scale;
        state.y = viewport.clientHeight / 2 - y * state.scale;
        state.fitMode = false;
        schedule();
    }

    function onResize() {
        if (state.fitMode) {
            fit();
        }
    }

    /** Shows another rendering of the same diagram (a new theme) at the same zoom, around the same centre. */
    function setDiagram(next) {
        const centreX = state.x + (natural.width * state.scale) / 2;
        const centreY = state.y + (natural.height * state.scale) / 2;
        attach(next);
        if (state.fitMode) {
            fit();
            return;
        }
        state.x = centreX - (natural.width * state.scale) / 2;
        state.y = centreY - (natural.height * state.scale) / 2;
        schedule();
    }

    /** Height the diagram takes when fitted to `width` (the page sizes its box from this). */
    function fittedHeight(width) {
        return natural.height * Math.min((width - pad.left - pad.right) / natural.width, fitCap) + pad.top + pad.bottom;
    }

    const isFitted = () => state.fitMode;

    /** A new size setting (the macro's Size): fit no wider than `width` from now on. */
    function setMaxFitWidth(width) {
        fitWidth = width;
        fitCap = Math.min(ownCap, fitWidth / natural.width);
        fit();
    }

    return { zoomBy, zoomTo, fit, reset, panBy, centerOn, onResize, setDiagram, fittedHeight, isFitted, setMaxFitWidth };
}

/**
 * Mouse, pen and touch input on the viewport: drag to pan, wheel and pinch to zoom.
 * @param {HTMLElement} viewport
 * @param {ReturnType<typeof createZoomController>} zoom
 * @param {{
 *   wheelNeedsModifier?: boolean,
 *   onPlainWheel?: () => void,
 *   canTouchPan?: () => boolean,
 *   onTap?: () => void,
 * }} [options]
 *   `wheelNeedsModifier`: zoom only on Ctrl/⌘ + wheel (and trackpad pinch, which the browser sends
 *   as Ctrl + wheel); a plain wheel is left alone so the page around keeps scrolling, and
 *   `onPlainWheel` is told about it. `canTouchPan`: whether one finger pans the diagram now (when it
 *   doesn't, the finger scrolls the page). `onTap`: a click or tap that did not move.
 */
export function bindPointerAndWheel(viewport, zoom, { wheelNeedsModifier = false, onPlainWheel, canTouchPan = () => true, onTap } = {}) {
    viewport.addEventListener('wheel', (event) => {
        const zoomGesture = event.ctrlKey || event.metaKey;
        if (wheelNeedsModifier && !zoomGesture) {
            if (event.deltaY !== 0) {
                onPlainWheel?.();
            }
            return;
        }
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
        // Clamp so one notch of a coarse mouse wheel does not jump several steps.
        const delta = Math.max(-120, Math.min(120, event.deltaY * unit));
        // Trackpad pinch arrives as Ctrl + wheel with small deltas: scale those up. A mouse wheel notch
        // with Ctrl held (how the page view zooms) is large (~100) and keeps the normal rate.
        const pinch = event.ctrlKey && Math.abs(delta) < 50;
        const factor = Math.exp(-delta * (pinch ? 0.01 : 0.002));
        const rect = viewport.getBoundingClientRect();
        zoom.zoomBy(factor, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    }, { passive: false });

    // Every pointer that is down, by id: one pans, two pinch.
    const pointers = new Map();
    let press = null;
    let pinchDistance = 0;
    const point = (event) => {
        const rect = viewport.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const twoPointers = () => [...pointers.values()].slice(0, 2);
    const distance = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y);

    viewport.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) {
            return;
        }
        // Links inside the diagram (Mermaid `click` directives) keep their own click.
        if (event.target.closest?.('a')) {
            return;
        }
        const touch = event.pointerType === 'touch';
        pointers.set(event.pointerId, point(event));
        if (pointers.size === 2) {
            pinchDistance = distance(twoPointers());
            press = null;
        } else if (pointers.size === 1) {
            press = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, moved: false };
        }
        // One finger on a fitted page diagram scrolls the page (touch-action lets the browser do it).
        if (touch && pointers.size === 1 && !canTouchPan()) {
            return;
        }
        try {
            viewport.setPointerCapture(event.pointerId);
        } catch {
            // The pointer is already gone (released before this ran): nothing to capture.
        }
        if (!touch) {
            event.preventDefault();
            // Focus for the + / - / 0 keys, without the keyboard focus ring: a mouse user shouldn't
            // get a blue border over the diagram they are dragging (Tab still shows it).
            viewport.focus({ preventScroll: true, focusVisible: false });
        }
    });
    viewport.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) {
            return;
        }
        pointers.set(event.pointerId, point(event));
        if (pointers.size >= 2) {
            const pair = twoPointers();
            const next = distance(pair);
            if (pinchDistance > 0 && next > 0) {
                zoom.zoomBy(next / pinchDistance, { x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 });
            }
            pinchDistance = next;
            return;
        }
        if (!press || event.pointerId !== press.id) {
            return;
        }
        if (!press.moved && Math.hypot(event.clientX - press.startX, event.clientY - press.startY) < TAP_SLOP) {
            return;
        }
        if (event.pointerType === 'touch' && !canTouchPan()) {
            return;
        }
        if (!press.moved) {
            press.moved = true;
            viewport.classList.add('is-panning');
        }
        zoom.panBy(event.clientX - press.x, event.clientY - press.y);
        press.x = event.clientX;
        press.y = event.clientY;
    });
    const endPress = (event, cancelled) => {
        if (!pointers.has(event.pointerId)) {
            return;
        }
        pointers.delete(event.pointerId);
        if (pointers.size < 2) {
            pinchDistance = 0;
        }
        if (press && event.pointerId === press.id) {
            const tapped = !cancelled && !press.moved;
            press = null;
            viewport.classList.remove('is-panning');
            if (tapped) {
                onTap?.();
            }
        }
    };
    viewport.addEventListener('pointerup', (event) => endPress(event, false));
    viewport.addEventListener('pointercancel', (event) => endPress(event, true));
}

/**
 * + / - / 0 and the arrow keys. The full-screen view listens on the whole document; the page view
 * only on its diagram, so the keys never fight with Confluence's own.
 * @param {EventTarget} target
 * @param {ReturnType<typeof createZoomController>} zoom
 * @param {{ onEscape?: () => void }} [options]
 */
export function bindZoomKeys(target, zoom, { onEscape } = {}) {
    target.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }
        // The theme and export menus use the arrow keys themselves.
        if (event.key !== 'Escape' && event.target.closest?.('.mc-menu')) {
            return;
        }
        const actions = {
            '+': () => zoom.zoomBy(STEP),
            '=': () => zoom.zoomBy(STEP),
            '-': () => zoom.zoomBy(1 / STEP),
            _: () => zoom.zoomBy(1 / STEP),
            0: () => zoom.reset(),
            ArrowLeft: () => zoom.panBy(PAN_KEY_STEP, 0),
            ArrowRight: () => zoom.panBy(-PAN_KEY_STEP, 0),
            ArrowUp: () => zoom.panBy(0, PAN_KEY_STEP),
            ArrowDown: () => zoom.panBy(0, -PAN_KEY_STEP),
            Escape: onEscape,
        };
        const action = actions[event.key];
        if (action) {
            event.preventDefault();
            action();
        }
    });
}
