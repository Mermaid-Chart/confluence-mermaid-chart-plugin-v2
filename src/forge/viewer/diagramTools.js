/**
 * Export, Share, Theme and Edit buttons for a diagram, used by the page view and the full-screen
 * pop-up. Edit opens the Mermaid editor inside Confluence; the rest needs no Mermaid Chart sign-in,
 * so it works for readers who can only view the page.
 */
import { THEMES } from '../../../shared/js/themes.js';
import {
    buildSvgExport,
    downloadBlob,
    exportFileName,
    imageToPngBlob,
    svgBlob,
    svgToPngBlob,
} from '../../../shared/js/diagramExport.js';
import analytics from '../editor/analytics.js';

// Set at build time (rollup.config.js, from MC_BASE_URL); the viewer never calls our server.
/* global __MC_BASE_URL__ */
const MC_BASE_URL = __MC_BASE_URL__;

const svg = (paths) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;

export const TOOL_ICONS = {
    download: svg('<path d="M8 2.5v7.5M4.75 7 8 10.25 11.25 7M3 13.5h10"/>'),
    share: svg('<circle cx="12" cy="3.75" r="1.75"/><circle cx="4" cy="8" r="1.75"/><circle cx="12" cy="12.25" r="1.75"/><path d="M5.6 7.1l4.8-2.5M5.6 8.9l4.8 2.5"/>'),
    theme: svg('<path d="M8 1.75a6.25 6.25 0 1 0 0 12.5c.9 0 1.25-.6 1.25-1.2 0-.9-.75-1.1-.75-1.9 0-.7.55-1.2 1.3-1.2h1.4a2.8 2.8 0 0 0 2.8-2.8C14 4 11.4 1.75 8 1.75z"/><circle cx="4.9" cy="7.2" r=".6"/><circle cx="7" cy="4.7" r=".6"/><circle cx="10.2" cy="4.9" r=".6"/>'),
    check: svg('<path d="M3.25 8.5l3 3 6.5-7"/>'),
    minus: svg('<path d="M3.5 8h9"/>'),
    plus: svg('<path d="M8 3.5v9M3.5 8h9"/>'),
    fit: svg('<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>'),
    close: svg('<path d="M4 4l8 8M12 4l-8 8"/>'),
    expand: svg('<path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9"/>'),
    edit: svg('<path d="M10.5 2.75l2.75 2.75L6 12.75 2.75 13.25l.5-3.25z"/><path d="M9 4.25l2.75 2.75"/>'),
    // An outlined cog (Lucide "settings", ISC licence), drawn on a 24px grid; stroke 2 there is
    // about the 1.6 of the 16px icons around it.
    settings: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>`,
};

/**
 * Link to the diagram in Mermaid Chart. A person without an account is asked to sign in or sign up there.
 * /app/diagrams/<id> is the plugin-friendly link: it keeps working if the diagram moves to another
 * project, and the web app sends it on to the editor for the diagram's latest version.
 */
function diagramLink(documentID, campaign) {
    if (!documentID || !MC_BASE_URL) {
        return '';
    }
    const query = new URLSearchParams({
        utm_source: 'mermaid_chart_confluence_plugin',
        utm_medium: 'confluence',
        utm_campaign: campaign,
    });
    return `${MC_BASE_URL}/app/diagrams/${encodeURIComponent(documentID)}?${query}`;
}

export const diagramShareLink = (documentID) => diagramLink(documentID, 'share_diagram');

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // The Forge frame may not be allowed to use the clipboard API: fall back to copying a selection.
    }
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
    document.body.appendChild(field);
    field.select();
    try {
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        field.remove();
    }
}

/**
 * A short message that clears itself, for "Link copied" and export failures.
 * @param {HTMLElement} element an element with role="status" that the caller has placed
 */
export function createToast(element) {
    let timer;
    element.setAttribute('role', 'status');
    element.setAttribute('aria-live', 'polite');
    element.hidden = true;
    return {
        show(text, { error = false, ms = 3500 } = {}) {
            clearTimeout(timer);
            element.textContent = text;
            element.classList.toggle('is-error', error);
            element.hidden = false;
            timer = setTimeout(() => {
                element.hidden = true;
            }, ms);
        },
    };
}

function toolButton({ icon, label, title = label, text, className }) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    // With visible text the accessible name is that text; the title adds the longer hint on hover.
    button.setAttribute('aria-label', text || label);
    button.title = title;
    button.innerHTML = text ? `${icon}<span>${text}</span>` : icon;
    return button;
}

/**
 * @param {{ documentID?: string, className: string, withLabel?: boolean, toast: { show: Function }, source: string }} options
 *   `source`: where the button is ('editPage', 'publishedPage' or 'fullscreen'), for analytics
 * @returns {HTMLButtonElement|null} null when the macro has no Mermaid Chart diagram to link to
 */
export function createShareControl({ documentID, className, withLabel = false, toast, source }) {
    const link = diagramShareLink(documentID);
    if (!link) {
        return null;
    }
    const button = toolButton({
        icon: TOOL_ICONS.share,
        label: 'Share',
        title: 'Copy link to this diagram in Mermaid Chart',
        text: withLabel ? 'Share' : '',
        className,
    });
    button.addEventListener('click', async () => {
        const copied = await copyText(link);
        toast.show(copied ? 'Link copied' : "Couldn't copy the link", { error: !copied });
        if (copied) {
            analytics.trackDiagramShared({ source, diagramID: documentID });
        }
    });
    return button;
}

/**
 * "Edit": opens the diagram in the Mermaid editor inside Confluence (never the web app in a tab).
 * @param {{
 *   className: string, toast: { show: Function }, text?: string,
 *   openEditor: () => Promise<boolean>, failure?: string,
 * }} options
 *   `openEditor` opens it (main.js picks how) and resolves false when it couldn't; `failure` is then
 *   shown. `text`: a visible label (the page view's "Edit"); icon only without it.
 * @returns {HTMLButtonElement}
 */
export function createEditControl({ className, toast, text = '', openEditor, failure = "Couldn't open the Mermaid editor" }) {
    const button = toolButton({ icon: text ? '' : TOOL_ICONS.edit, label: 'Edit diagram', text, className });
    button.setAttribute('aria-label', 'Edit diagram');
    button.title = 'Edit this diagram in the Mermaid editor';
    let busy = false;
    button.addEventListener('click', async () => {
        if (busy) {
            return;
        }
        busy = true;
        try {
            if (!(await openEditor())) {
                toast.show(failure, { error: true, ms: 6000 });
            }
        } catch (error) {
            console.warn({ err: error?.message }, 'Opening the Mermaid editor failed');
            toast.show(failure, { error: true, ms: 6000 });
        } finally {
            busy = false;
        }
    });
    return button;
}

/**
 * "Theme" button with the list of Mermaid themes (the same list as the VS Code extension).
 * @param {boolean} enabled false when the diagram has no Mermaid source to redraw
 * @param {(themeId: string) => void} onSelect
 * @param {{ className?: string, onIntent?: () => void }} [options] `onIntent` runs the first time the
 *   pointer or focus reaches the button, before any pick (to start loading the theme renderer).
 */
export function createThemeControl(enabled, onSelect, { className = 'mc-fs-btn', onIntent } = {}) {
    const menu = createMenuButton({
        className,
        icon: TOOL_ICONS.theme,
        text: 'Theme',
        title: enabled ? 'Theme' : 'Themes are not available for this diagram.',
        iconOnly: true,
        menuLabel: 'Theme',
        itemRole: 'menuitemradio',
        entries: THEMES.map(({ id, label }) => ({ value: id, text: label })),
        onSelect,
    });
    menu.trigger.disabled = !enabled;
    if (enabled && onIntent) {
        const once = () => {
            menu.trigger.removeEventListener('pointerenter', once);
            menu.trigger.removeEventListener('focus', once);
            onIntent();
        };
        menu.trigger.addEventListener('pointerenter', once);
        menu.trigger.addEventListener('focus', once);
    }
    /** Ticks the theme in use; '' ticks none. */
    const setValue = (value) => {
        for (const item of menu.items) {
            item.setAttribute('aria-checked', String(item.dataset.value === value));
        }
    };
    return { wrap: menu.wrap, trigger: menu.trigger, setValue };
}

/**
 * A button that opens a small menu under it (used for Theme and Export).
 * Closes on Escape (without closing the pop-up around it), on a click elsewhere and after a pick;
 * Up/Down move between the entries.
 * @param {{
 *   className: string, icon: string, text: string, title?: string, menuLabel: string,
 *   itemRole?: 'menuitem'|'menuitemradio', iconOnly?: boolean,
 *   entries: { value: string, text: string }[],
 *   onOpen?: (items: HTMLButtonElement[]) => void,
 *   onSelect: (value: string) => void,
 * }} options
 */
export function createMenuButton({ className, icon, text, title, menuLabel, itemRole = 'menuitem', iconOnly = false, entries, onOpen, onSelect }) {
    const wrap = document.createElement('div');
    wrap.className = 'mc-menu-wrap';

    // Icon-only: `text` is still the button's name (tooltip and screen readers), just not drawn.
    const trigger = toolButton({ icon, label: text, title, text: iconOnly ? '' : text, className });
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');

    const menu = document.createElement('div');
    menu.className = 'mc-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', menuLabel);
    menu.hidden = true;

    const items = entries.map((entry) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'mc-menu-item';
        item.setAttribute('role', itemRole);
        item.dataset.value = entry.value;
        if (itemRole === 'menuitemradio') {
            item.setAttribute('aria-checked', 'false');
            item.innerHTML = `<span class="mc-menu-check">${TOOL_ICONS.check}</span><span class="mc-menu-label"></span>`;
            item.querySelector('.mc-menu-label').textContent = entry.text;
        } else {
            item.textContent = entry.text;
        }
        menu.appendChild(item);
        return item;
    });

    const isOpen = () => !menu.hidden;
    function setOpen(open, { restoreFocus = false } = {}) {
        if (open) {
            onOpen?.(items);
        }
        menu.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            const enabled = items.filter((item) => !item.disabled);
            (enabled.find((item) => item.getAttribute('aria-checked') === 'true') ?? enabled[0])?.focus();
        } else if (restoreFocus) {
            trigger.focus();
        }
    }

    trigger.addEventListener('click', () => setOpen(!isOpen()));
    items.forEach((item) => item.addEventListener('click', () => {
        setOpen(false, { restoreFocus: true });
        onSelect(item.dataset.value);
    }));

    wrap.addEventListener('keydown', (event) => {
        if (!isOpen()) {
            return;
        }
        if (event.key === 'Escape') {
            // Closes the menu only; the pop-up's own Escape handler must not close the whole view.
            event.stopPropagation();
            event.preventDefault();
            setOpen(false, { restoreFocus: true });
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.stopPropagation();
            event.preventDefault();
            const enabled = items.filter((item) => !item.disabled);
            const index = enabled.indexOf(document.activeElement);
            const step = event.key === 'ArrowDown' ? 1 : -1;
            enabled[(index + step + enabled.length) % enabled.length]?.focus();
        }
    });
    document.addEventListener('pointerdown', (event) => {
        if (isOpen() && !wrap.contains(event.target)) {
            setOpen(false);
        }
    });

    wrap.append(trigger, menu);
    return { wrap, trigger, items };
}

/**
 * What an export is made from: the diagram as it is on screen right now, so the file
 * matches what the reader sees (including a theme they picked in full screen).
 * @typedef {{ svg: SVGSVGElement|null, img: HTMLImageElement|null, background: string, names: string[] }} ExportSource
 */

async function exportDiagram(source, format) {
    const name = exportFileName(...source.names);
    if (format === 'svg') {
        downloadBlob(svgBlob(buildSvgExport(source.svg, { background: source.background }).markup), `${name}.svg`);
        return `${name}.svg`;
    }
    const blob = source.svg
        ? await svgToPngBlob(buildSvgExport(source.svg, { background: source.background }), { background: source.background })
        : await imageToPngBlob(source.img, { background: source.background });
    downloadBlob(blob, `${name}.png`);
    return `${name}.png`;
}

/**
 * "Export" button with a PNG / SVG menu (the full-screen view; "Download" on the page).
 * @param {{ getSource: () => ExportSource | null, className: string, toast: { show: Function }, text?: string, iconOnly?: boolean }} options
 *   `text`: the button's name ("Export" by default), drawn next to the icon unless `iconOnly`.
 * @returns {HTMLElement}
 */
export function createExportControl({ getSource, className, toast, text = '', iconOnly = !text }) {
    let busy = false;
    async function run(format) {
        if (busy) {
            return;
        }
        const source = getSource();
        if (!source || (!source.svg && !source.img)) {
            toast.show("There's no diagram to export", { error: true });
            return;
        }
        busy = true;
        menu.wrap.classList.add('is-busy');
        try {
            const file = await exportDiagram(source, format);
            toast.show(`Exported ${file}`);
        } catch (error) {
            console.error({ err: error.message }, 'Export failed');
            toast.show(
                format === 'png' && source.svg
                    ? "Couldn't export the PNG. Try SVG instead."
                    : "Couldn't export the diagram",
                { error: true },
            );
        } finally {
            busy = false;
            menu.wrap.classList.remove('is-busy');
        }
    }

    const menu = createMenuButton({
        className,
        icon: TOOL_ICONS.download,
        text: text || 'Export',
        title: 'Download as PNG or SVG',
        iconOnly,
        menuLabel: 'Export format',
        entries: [
            { value: 'png', text: 'PNG' },
            { value: 'svg', text: 'SVG' },
        ],
        // A diagram saved as PNG has no vector to export.
        onOpen: (items) => {
            items.find((item) => item.dataset.value === 'svg').disabled = !getSource()?.svg;
        },
        onSelect: run,
    });
    return menu.wrap;
}
