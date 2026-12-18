/**
 * Minimap: the whole diagram, small, in a corner, with a frame around the part on screen. A click or
 * a drag on it moves the view there. Used by the page view (inlineView.js) and the full-screen pop-up
 * (fullscreen.js); their CSS shows it only while the diagram is zoomed in.
 */
import { buildSvgExport, svgBlob } from '../../../shared/js/diagramExport.js';

const MAX_WIDTH = 160;
const MAX_HEIGHT = 100;
// A tall, narrow diagram still gets a minimap wide enough to hit, growing taller up to MAX_TALL.
const MIN_WIDTH = 40;
const MAX_TALL = 200;

/** Minimap px per diagram unit for a diagram of this size. */
export function minimapRatio({ width, height }) {
    const fit = Math.min(MAX_WIDTH / width, MAX_HEIGHT / height);
    return Math.min(Math.max(fit, MIN_WIDTH / width), MAX_TALL / height);
}

/**
 * @param {(x: number, y: number) => void} centerOn moves the view to that diagram point (panZoom.js)
 * @returns {{ element: HTMLElement, setDiagram: Function, update: Function }}
 *   `setDiagram` with each new rendering (a theme, a Sync); `update` with every zoom onChange state.
 */
export function createMinimap(centerOn) {
    const root = document.createElement('div');
    root.className = 'mc-minimap';
    // Mouse and touch only: the arrow keys already pan, and a thumbnail tells a screen reader nothing.
    root.setAttribute('aria-hidden', 'true');
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    const frame = document.createElement('div');
    frame.className = 'mc-minimap-view';
    root.append(img, frame);

    let url = '';
    // Minimap px per diagram unit.
    let ratio = 1;

    function setDiagram(diagram) {
        URL.revokeObjectURL(url);
        url = '';
        if (diagram.svg) {
            // A picture, not a second copy of the SVG: Mermaid's styles and arrowheads use ids that a
            // copy on the same page would duplicate.
            url = URL.createObjectURL(svgBlob(buildSvgExport(diagram.svg, { background: '' }).markup));
            img.src = url;
        } else {
            img.src = diagram.img.src;
        }
    }

    function update({ visible, natural }) {
        ratio = minimapRatio(natural);
        root.style.width = `${natural.width * ratio}px`;
        root.style.height = `${natural.height * ratio}px`;
        // Kept inside the diagram: where the view goes past its edges, the frame's border would be cut off.
        const left = Math.max(0, visible.x);
        const top = Math.max(0, visible.y);
        const right = Math.min(natural.width, visible.x + visible.width);
        const bottom = Math.min(natural.height, visible.y + visible.height);
        frame.style.left = `${left * ratio}px`;
        frame.style.top = `${top * ratio}px`;
        frame.style.width = `${Math.max(0, right - left) * ratio}px`;
        frame.style.height = `${Math.max(0, bottom - top) * ratio}px`;
    }

    const jump = (event) => {
        const rect = root.getBoundingClientRect();
        centerOn((event.clientX - rect.left) / ratio, (event.clientY - rect.top) / ratio);
    };
    root.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) {
            return;
        }
        event.preventDefault();
        try {
            root.setPointerCapture(event.pointerId);
        } catch {
            // The pointer is already gone: the jump below still happens.
        }
        jump(event);
    });
    root.addEventListener('pointermove', (event) => {
        if (root.hasPointerCapture(event.pointerId)) {
            jump(event);
        }
    });

    return { element: root, setDiagram, update };
}
