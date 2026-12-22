import { events, view } from '@forge/bridge';
import { createDiagramElement, createDiagramFromConfig } from '../../../shared/js/diagramMount.js';
import { TOOL_ICONS, createExportControl, createShareControl, createThemeControl, createToast } from './diagramTools.js';
import { STEP, bindPointerAndWheel, bindZoomKeys, createZoomController } from './panZoom.js';
import { createMinimap } from './minimap.js';
import { BACKGROUNDS, THEMES, declaredTheme, isDarkTheme, preloadTheming, renderThemed, sourceTitle } from './theme.js';

/** Modal context flag: the viewer resource opened by Modal() renders this view instead of the macro. */
export const FULLSCREEN_MODE = 'mermaid-fullscreen';

/**
 * Event this pop-up sends to the page frame behind it each time the reader picks a theme, so the
 * diagram on the page changes with it. The page (main.js) saves the last pick when the pop-up closes.
 * Every Mermaid macro frame on the page hears the event, so it names the macro that opened this
 * pop-up (`origin`, from the modal context) and the others ignore it.
 * Payload: { themeId, origin }.
 */
export const THEME_PICKED_EVENT = 'mermaid-theme-picked';

const icon = (name) => TOOL_ICONS[name];

function button({ label, title, html, className = '' }) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `mc-fs-btn ${className}`.trim();
    b.setAttribute('aria-label', label);
    b.title = title;
    b.innerHTML = html;
    return b;
}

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

/** Confluence's colour mode, from the Forge context ('auto' follows the browser). */
function isConfluenceDark(theme) {
    const mode = theme?.colorMode;
    if (mode === 'auto') {
        return window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;
    }
    return mode === 'dark';
}

/**
 * Build the page shown inside the zoom pop-up (modal).
 * @param {object} extension Forge extension context (modal payload and macro config)
 * @param {{ theme?: { colorMode?: string } | null }} [options] `theme` is Confluence's colour mode
 */
export function renderFullscreen(extension, { theme: confluenceTheme } = {}) {
    document.documentElement.classList.add('mc-fs');
    const { modal = {}, config = {} } = extension;
    const close = () => view.close().catch(() => {});
    const caption = modal.caption || config.caption || '';
    const source = [modal.source, config.mcSourceCode].find((s) => typeof s === 'string' && s.trim()) || '';
    const confluenceDark = isConfluenceDark(confluenceTheme);

    const root = el('div', 'mc-fs-root');
    root.classList.toggle('is-dark', confluenceDark);
    const toolbar = el('div', 'mc-fs-toolbar');
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Diagram view controls');
    const title = el('div', 'mc-fs-title', caption || 'Mermaid diagram');
    const controls = el('div', 'mc-fs-controls');
    const zoomOut = button({ label: 'Zoom out', title: 'Zoom out (−)', html: icon('minus') });
    const readout = el('span', 'mc-fs-zoom', '100%');
    readout.setAttribute('aria-live', 'polite');
    readout.title = 'Current zoom';
    const zoomIn = button({ label: 'Zoom in', title: 'Zoom in (+)', html: icon('plus') });
    const fitBtn = button({ label: 'Fit to screen', title: 'Fit to screen', html: `${icon('fit')}<span>Fit</span>` });
    const closeBtn = button({ label: 'Close', title: 'Close (Esc)', html: icon('close'), className: 'mc-fs-close' });

    // Theme and Export float over the diagram, top left; the toolbar keeps the title, zoom and Close.
    const toastEl = el('div', 'mc-fs-toast');
    const toaster = createToast(toastEl);
    let pickTheme = () => {};
    const themeControl = createThemeControl(Boolean(source), (value) => pickTheme(value));
    let current = null;
    // The diagram opens as it is on the page: with the theme a reader saved there, else the theme its
    // own source declares (if any).
    const pageTheme = THEMES.some(({ id }) => id === modal.pageTheme) ? modal.pageTheme : '';
    let themeId = pageTheme || declaredTheme(source);
    themeControl.setValue(themeId);
    const exportControl = createExportControl({
        className: 'mc-fs-btn',
        toast: toaster,
        getSource: () => current && {
            svg: current.svg,
            img: current.img,
            background: isDarkTheme(themeId) ? BACKGROUNDS.dark : BACKGROUNDS.light,
            names: [caption, sourceTitle(source)],
        },
    });
    const documentID = modal.documentID || config.documentID;
    // The same Share as on the page: copies the diagram's link in Mermaid Chart.
    const shareControl = createShareControl({ documentID, className: 'mc-fs-btn', toast: toaster, source: 'fullscreen' });
    const floating = el('div', 'mc-fs-float');
    floating.setAttribute('role', 'toolbar');
    floating.setAttribute('aria-label', 'Diagram theme, export and share');
    floating.append(themeControl.wrap, el('span', 'mc-fs-sep'), exportControl);
    if (shareControl) {
        floating.append(el('span', 'mc-fs-sep'), shareControl);
    }

    controls.append(
        zoomOut,
        readout,
        zoomIn,
        el('span', 'mc-fs-sep'),
        fitBtn,
        el('span', 'mc-fs-sep'),
        closeBtn,
    );
    toolbar.append(title, controls);

    const viewport = el('div', 'mc-fs-viewport');
    viewport.tabIndex = 0;
    viewport.setAttribute('aria-label', 'Diagram. Drag to pan, scroll to zoom.');
    const stage = el('div', 'mc-fs-stage');
    viewport.appendChild(stage);
    // The floating buttons are beside the viewport, not inside it, so a click on them never starts a pan.
    // Fitted until the first zoom says otherwise, so the minimap doesn't flash in.
    const canvas = el('div', 'mc-fs-canvas is-fitted');
    // The message shows at the top of the canvas, near Share and Export, where the eye already is.
    canvas.append(viewport, floating, toastEl);
    root.append(toolbar, canvas);
    document.body.replaceChildren(root);
    closeBtn.addEventListener('click', close);

    // Prefer the payload the page view already rendered; macro config is the fallback.
    const diagram = createDiagramElement(modal.diagram) || createDiagramFromConfig(config);
    if (!diagram) {
        [zoomOut, zoomIn, fitBtn].forEach((b) => { b.disabled = true; });
        themeControl.trigger.disabled = true;
        exportControl.querySelector('button').disabled = true;
        viewport.appendChild(el('p', 'mc-fs-error', 'The diagram could not be loaded.'));
        bindZoomKeys(document, { zoomBy() {}, reset() {}, panBy() {} }, { onEscape: close });
        closeBtn.focus();
        return;
    }
    stage.appendChild(diagram.element);
    current = diagram;
    root.classList.toggle('has-dark-canvas', isDarkTheme(themeId));

    const start = () => {
        // Bottom right of the canvas, shown only while zoomed in (CSS).
        const minimap = createMinimap((x, y) => zoom.centerOn(x, y));
        minimap.setDiagram(diagram);
        canvas.appendChild(minimap.element);
        const zoom = createZoomController({
            viewport,
            stage,
            diagram,
            readout,
            onChange: (state) => {
                canvas.classList.toggle('is-fitted', state.fitMode);
                minimap.update(state);
            },
        });
        zoomIn.addEventListener('click', () => zoom.zoomBy(STEP));
        zoomOut.addEventListener('click', () => zoom.zoomBy(1 / STEP));
        fitBtn.addEventListener('click', () => zoom.fit());
        bindPointerAndWheel(viewport, zoom);
        bindZoomKeys(document, zoom, { onEscape: close });
        window.addEventListener('resize', () => zoom.onResize());
        zoom.fit();
        viewport.focus({ preventScroll: true });

        // Only the reader's own view changes: the saved diagram stays as it is on the page.
        let latestRequest = 0;
        const show = (next, nextThemeId) => {
            stage.replaceChildren(next.element);
            current = next;
            themeId = nextThemeId;
            themeControl.setValue(nextThemeId);
            root.classList.toggle('has-dark-canvas', isDarkTheme(nextThemeId));
            minimap.setDiagram(next);
            zoom.setDiagram(next);
        };
        // `announce: false` is for a theme the viewer applies by itself (Confluence dark mode): only a
        // reader's own pick is passed on to the page.
        const applyTheme = async (nextThemeId, { announce = true } = {}) => {
            const request = (latestRequest += 1);
            root.classList.add('is-theming');
            try {
                const themed = createDiagramElement(await renderThemed(source, nextThemeId));
                if (!themed) {
                    throw new Error('The themed diagram could not be mounted.');
                }
                if (request === latestRequest) {
                    show(themed, nextThemeId);
                    if (announce) {
                        events.emit(THEME_PICKED_EVENT, { themeId: nextThemeId, origin: modal.origin }).catch((error) => {
                            console.warn({ err: error?.message }, 'Could not tell the page about the theme');
                        });
                    }
                }
            } catch (error) {
                console.error({ err: error.message, theme: nextThemeId }, 'Applying the theme failed');
                if (request === latestRequest) {
                    themeControl.setValue(themeId);
                    toaster.show("Couldn't apply that theme to this diagram", { error: true });
                }
            } finally {
                if (request === latestRequest) {
                    root.classList.remove('is-theming');
                }
            }
        };
        pickTheme = (value) => applyTheme(value);

        // Confluence in dark mode: open in the matching dark theme. The reader can still switch.
        // A theme saved on the page wins over this.
        if (confluenceDark && source && !pageTheme) {
            // Keep the saved diagram out of sight until the dark one is ready; it stays if that fails.
            root.classList.add('is-loading-theme');
            themeControl.setValue('dark');
            applyTheme('dark', { announce: false }).then(() => {
                themeControl.setValue(themeId);
                root.classList.remove('is-loading-theme');
            });
        } else if (source) {
            // Fetch the Mermaid library in the background while the reader looks at the diagram, so the
            // first theme pick does not wait for the download. After the first paint, so it never delays it.
            setTimeout(() => preloadTheming(source), 0);
        }
    };

    if (diagram.img && !diagram.img.complete) {
        diagram.img.addEventListener('load', start, { once: true });
    } else {
        start();
    }
}
