/**
 * The diagram on the page with its own zoom, pan and tools, so a reader doesn't need the pop-up:
 *
 *   ┌───────────────────────────────────────────────────────────────────────────────────┐
 *   │ [Theme] [⬇]     [−] 100% [+] │ ⤢ Fullscreen │ Last updated 2 min ago [⟳] [⚙] [Share] [Edit] │
 *   │                                                                                   │
 *   │                   diagram (zooms and pans inside the box)                         │
 *   │                              status messages                                      │
 *   └───────────────────────────────────────────────────────────────────────────────────┘
 *
 * The box spans the whole macro; the macro's size setting only caps how wide the diagram is drawn
 * when fitted.
 *
 * The bars are always shown, over a strip that the fitted diagram leaves free: Theme and Download
 * (icons) at the top left, the main bar at the top right.
 * They, and the whole frame edge to edge, take the diagram's background: see-through light on a
 * light diagram, see-through dark on a dark one. The box keeps the diagram's fitted height, so
 * zooming never makes the page jump; it is never shorter than MIN_BOX_HEIGHT, so the menus have
 * room (they scroll inside the box: nothing can be drawn outside the macro's frame).
 *
 * A plain mouse wheel keeps scrolling Confluence: the zoom buttons, Ctrl/⌘ + wheel and trackpad
 * pinch zoom, drag pans, + / - / 0 work once the diagram has focus. On the published page a click
 * (without dragging) also opens the full-screen pop-up; in the page editor it doesn't.
 */
import { describeUpdated } from '../../../shared/js/updatedLabel.js';
import {
    TOOL_ICONS,
    createEditControl,
    createExportControl,
    createShareControl,
    createThemeControl,
    createToast,
} from './diagramTools.js';
import { STEP, bindPointerAndWheel, bindZoomKeys, createZoomController } from './panZoom.js';
import { createMinimap } from './minimap.js';
import { BACKGROUNDS } from './theme.js';

const MIN_BOX_HEIGHT = 240;
// The strip at the top that the fitted diagram leaves free for the bar (bar height + margins).
const BAR_STRIP = 48;
// The strip at the bottom left free for the Mermaid badge, so the fitted diagram never sits under it.
const BADGE_STRIP = 36;
// The Mermaid logo (public/mermaid-icon.svg), inline so the badge needs no request.
const MERMAID_LOGO = '<svg width="16" height="16" viewBox="0 0 490.16 490.16" aria-hidden="true" focusable="false"><rect width="490.16" height="490.16" rx="84.61" fill="#ff3670"/><path fill="#fff" d="M407.48,111.18A165.2,165.2,0,0,0,245.08,220,165.2,165.2,0,0,0,82.68,111.18a165.5,165.5,0,0,0,72.06,143.64,88.81,88.81,0,0,1,38.53,73.45v50.86H296.9V328.27a88.8,88.8,0,0,1,38.52-73.45,165.41,165.41,0,0,0,72.06-143.64Z"/><path fill="#fff" d="M160.63,328.27a56.09,56.09,0,0,0-24.27-46.49,198.74,198.74,0,0,1-28.54-23.66A196.87,196.87,0,0,1,82.53,227V379.13h78.1Z"/><path fill="#fff" d="M329.53,328.27a56.09,56.09,0,0,1,24.27-46.49,198.74,198.74,0,0,0,28.54-23.66A196.87,196.87,0,0,0,407.63,227V379.13h-78.1Z"/></svg>';
const HINT_MS = 1500;
const UPDATED_REFRESH_MS = 60_000;

const icon = (paths) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
const ICONS = {
    zoomOut: icon('<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4L14 14M5 7h4"/>'),
    zoomIn: icon('<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4L14 14M5 7h4M7 5v4"/>'),
};

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
        node.className = className;
    }
    if (text) {
        node.textContent = text;
    }
    return node;
}

/**
 * @param {{ label: string, title?: string, icon: string, text?: string, className?: string }} options
 *   `text`: a visible label next to the icon (the accessible name stays `label`).
 */
function barButton({ label, title = label, icon: iconHtml, text = '', className = '' }) {
    const button = el('button', `mc-bar-btn ${className}`.trim());
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = title;
    button.innerHTML = text ? `${iconHtml}<span class="mc-bar-label">${text}</span>` : iconHtml;
    return button;
}

const separator = () => el('span', 'mc-bar-sep');

function zoomModifierName() {
    const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
    return /mac|iphone|ipad/i.test(platform) ? '⌘' : 'Ctrl';
}

/** True when a CSS colour (as the browser reports it, rgb()/rgba()) is dark. */
function isDarkColor(color) {
    const [r, g, b, a = 1] = (String(color).match(/[\d.]+/g) || []).map(Number);
    if ([r, g, b].some((v) => !Number.isFinite(v)) || a === 0) {
        return false;
    }
    // Relative luminance (sRGB, simplified): below the middle grey reads as dark.
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

/**
 * @param {{
 *   container: HTMLElement,
 *   maxFitWidth?: number,
 *   documentID?: string,
 *   openEditor?: () => Promise<boolean>,
 *   canTheme: boolean,
 *   openFullscreen: () => void,
 *   onPickTheme: (themeId: string) => void,
 *   onThemeIntent?: () => void,
 *   exportNames: () => string[],
 * }} options
 *   `maxFitWidth`: the macro's size setting in px (caps the fitted diagram). `openEditor`: "Edit"
 *   beside Share opens the Mermaid editor this way (no Edit without it). Only the full-screen button
 *   opens full screen.
 *   `exportNames`: candidates for the file name.
 */
export function createInlineView({
    container,
    maxFitWidth = Infinity,
    documentID,
    source,
    openEditor,
    canTheme,
    openFullscreen,
    onPickTheme,
    onThemeIntent,
    exportNames,
}) {
    const box = el('div', 'mc-box is-fitted is-interactive');

    const viewport = el('div', 'mc-viewport');
    const stage = el('div', 'mc-stage');
    viewport.appendChild(stage);
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'group');
    viewport.setAttribute(
        'aria-label',
        `Mermaid diagram. Drag to move it, hold ${zoomModifierName()} and scroll to zoom.`,
    );

    // Notices that stay (Sync's) sit at the bottom; short messages ("Link copied") show at the top,
    // near the buttons, as in the full-screen view.
    const statusEl = el('div', 'mc-status');
    const toastWrap = el('div', 'mc-status mc-status-top');
    const toastEl = el('p', 'mc-status-msg');
    toastWrap.appendChild(toastEl);
    const toast = createToast(toastEl);

    let current = null;
    let dark = false;

    // Top right: zoom, Fullscreen, when it was last saved, Sync (sync.js fills its slot), Share, Edit.
    // Top left: Theme and Download, icons only.
    const zoomOut = barButton({ label: 'Zoom out', title: 'Zoom out (−)', icon: ICONS.zoomOut });
    // The percentage is also the way back: a click fits the diagram again.
    const readout = el('button', 'mc-bar-zoom', '100%');
    readout.type = 'button';
    readout.title = 'Fit to the page';
    readout.setAttribute('aria-label', 'Zoom level. Click to fit the diagram.');
    const zoomIn = barButton({ label: 'Zoom in', title: 'Zoom in (+)', icon: ICONS.zoomIn });
    const expandBtn = barButton({ label: 'Fullscreen', title: 'Open full screen', icon: TOOL_ICONS.expand, text: 'Fullscreen' });
    expandBtn.addEventListener('click', openFullscreen);
    const download = createExportControl({
        className: 'mc-bar-btn',
        // Icon only, like Theme next to it; "Download" stays its name for tooltips and screen readers.
        text: 'Download',
        iconOnly: true,
        toast,
        getSource: () => current && {
            svg: current.svg,
            img: current.img,
            background: dark ? BACKGROUNDS.dark : BACKGROUNDS.light,
            names: exportNames(),
        },
    });
    const updated = el('time', 'mc-updated');
    updated.hidden = true;
    const syncSlot = el('span', 'mc-bar-group mc-sync-slot');
    const settingsSlot = el('span', 'mc-bar-group mc-settings-slot');
    const share = createShareControl({ documentID, className: 'mc-bar-btn mc-bar-outline', withLabel: true, toast, source });
    const edit = openEditor
        ? createEditControl({ className: 'mc-bar-btn mc-bar-primary', toast, text: 'Edit', openEditor })
        : null;
    const themeControl = createThemeControl(canTheme, onPickTheme, { className: 'mc-bar-btn', onIntent: onThemeIntent });

    const bar = el('div', 'mc-bar');
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Diagram controls');
    bar.append(zoomOut, readout, zoomIn, separator(), expandBtn, separator(), updated, syncSlot, settingsSlot);
    [share, edit].filter(Boolean).forEach((button) => bar.appendChild(button));

    const themeBar = el('div', 'mc-bar mc-bar-side');
    themeBar.setAttribute('role', 'toolbar');
    themeBar.setAttribute('aria-label', 'Diagram theme and download');
    themeBar.append(themeControl.wrap, download);

    const bars = el('div', 'mc-bars');
    bars.append(themeBar, bar);

    const hint = el('div', 'mc-zoom-hint', `Hold ${zoomModifierName()} and scroll to zoom`);
    hint.setAttribute('aria-hidden', 'true');
    hint.hidden = true;
    let hintTimer;
    const showHint = () => {
        hint.hidden = false;
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => {
            hint.hidden = true;
        }, HINT_MS);
    };

    // "Mermaid" with the logo at the bottom left. It sits on the box, not on the zoomed stage, so it
    // keeps its place and size while the diagram zooms and pans, and lets drags and clicks through.
    const badge = el('div', 'mc-badge');
    badge.innerHTML = `${MERMAID_LOGO}<span>Mermaid</span>`;

    let zoom = null;
    // Bottom right, on the box like the badge; shown only while zoomed in (CSS).
    const minimap = createMinimap((x, y) => zoom?.centerOn(x, y));

    box.append(viewport, bars, badge, minimap.element, hint, statusEl, toastWrap);
    container.replaceChildren(box);

    const withZoom = (action) => () => zoom && action(zoom);
    zoomIn.addEventListener('click', withZoom((z) => z.zoomBy(STEP)));
    zoomOut.addEventListener('click', withZoom((z) => z.zoomBy(1 / STEP)));
    readout.addEventListener('click', withZoom((z) => z.fit()));

    /** The box takes the diagram's fitted height at the current width (never less than the minimum). */
    function updateHeight() {
        if (!zoom) {
            return;
        }
        const height = Math.max(MIN_BOX_HEIGHT, Math.ceil(zoom.fittedHeight(box.clientWidth)));
        box.style.height = `${height}px`;
        box.style.setProperty('--mc-box-height', `${height}px`);
    }

    /**
     * The whole macro takes the diagram's own background (a theme's, or one Mermaid Chart drew the
     * diagram with): the box, the bar and the frame around them, up to the frame's edges. Otherwise
     * a dark diagram shows as a dark block inside a white border.
     */
    function matchBackground(diagram, darkHint) {
        const background = diagram.svg?.style.backgroundColor || '';
        box.style.backgroundColor = background;
        dark = background ? isDarkColor(background) : darkHint;
        box.classList.toggle('is-dark', dark);
        const frame = document.documentElement;
        frame.style.backgroundColor = background;
        frame.classList.toggle('mc-page-dark', dark);
    }

    function start(diagram) {
        zoom = createZoomController({
            viewport,
            stage,
            diagram,
            readout,
            insets: { top: BAR_STRIP, right: 0, bottom: BADGE_STRIP, left: 0 },
            keepOwnMaxWidth: true,
            maxFitWidth,
            onChange: (state) => {
                box.classList.toggle('is-fitted', state.fitMode);
                minimap.update(state);
            },
        });
        bindPointerAndWheel(viewport, zoom, {
            wheelNeedsModifier: true,
            onPlainWheel: showHint,
            // At the fitted size one finger scrolls the page; once zoomed in it moves the diagram.
            canTouchPan: () => !zoom.isFitted(),
        });
        bindZoomKeys(viewport, zoom);
        let lastWidth = 0;
        new ResizeObserver(() => {
            // A new width sets the height. A height change alone (the Settings panel closing) only
            // refits, else the diagram stays placed for the taller box and is cut off.
            if (box.clientWidth !== lastWidth) {
                lastWidth = box.clientWidth;
                updateHeight();
            }
            zoom.onResize();
        }).observe(box);
        updateHeight();
        zoom.fit();
    }

    function mount(diagram, darkHint) {
        stage.replaceChildren(diagram.element);
        current = diagram;
        minimap.setDiagram(diagram);
        matchBackground(diagram, darkHint);
        if (!zoom) {
            start(diagram);
            return;
        }
        zoom.setDiagram(diagram);
        updateHeight();
        zoom.onResize();
    }

    let updatedAt = '';
    const renderUpdated = () => {
        const label = describeUpdated(updatedAt);
        updated.hidden = !label;
        if (label) {
            updated.textContent = label.text;
            updated.title = label.title;
            updated.dateTime = label.iso;
        }
    };
    setInterval(renderUpdated, UPDATED_REFRESH_MS);

    return {
        toast,
        /** Where sync.js puts its button and its message, and settings.js its button and panel. */
        slots: { sync: syncSlot, status: statusEl, settings: settingsSlot, panel: box },
        /** A new Size setting: the diagram is fitted no wider than `width` px. */
        setMaxFitWidth(width) {
            if (!zoom) {
                return;
            }
            zoom.setMaxFitWidth(width);
            updateHeight();
            zoom.onResize();
        },
        /**
         * Shows a rendering of the diagram (Mermaid Chart's own, or one in a theme) at the current zoom.
         * @param {{ element: HTMLElement, svg: SVGSVGElement|null, img: HTMLImageElement|null }} diagram
         * @param {{ dark?: boolean }} [options] `dark`: the rendering is meant for a dark background
         *   (used when the diagram doesn't carry a background of its own)
         */
        show(diagram, { dark: darkHint = false } = {}) {
            if (diagram.img && !diagram.img.complete) {
                diagram.img.addEventListener('load', () => mount(diagram, darkHint), { once: true });
                return;
            }
            mount(diagram, darkHint);
        },
        /** Ticks the theme in the Theme menu ('' ticks none). */
        setTheme: (themeId) => themeControl.setValue(themeId),
        /** The macro's updatedAt (ms since 1970); no label when it is missing. */
        setUpdatedAt(value) {
            updatedAt = value ?? '';
            renderUpdated();
        },
    };
}
