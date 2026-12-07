import { events, view, Modal } from '@forge/bridge';
import { IMAGE_SIZES } from '../../../shared/js/constatnts.js';
import DOMPurify from '../../../shared/vendor/dompurify/purify.es.mjs';
import { installSvgSanitizer } from '../../../shared/js/imageUtils.js';
import { createDiagramFromConfig } from '../../../shared/js/diagramMount.js';
import { isKnownTheme } from '../../../shared/js/themes.js';
import { createShareControl, createToast } from './diagramTools.js';
import { FULLSCREEN_MODE, THEME_PICKED_EVENT, renderFullscreen } from './fullscreen.js';
import { addSyncControl } from './sync.js';
import { diagramVersion, loadPageTheme, propertiesPath, savePageTheme } from './pageThemes.js';
import { isDarkTheme, renderThemed } from './theme.js';
import '../../../shared/css/general.css';
import './viewer.css';
import './fullscreen.css';

installSvgSanitizer(DOMPurify);

const EXPAND_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9"/></svg>';

function resolveSizeWidth(size) {
    const key = size && IMAGE_SIZES[size] ? size : 'Medium';
    return (IMAGE_SIZES[key] || IMAGE_SIZES.Medium || IMAGE_SIZES.Small).width;
}

/**
 * Opens this same viewer resource in a pop-up modal (no extra manifest resource).
 * 'xlarge' is Forge's largest dialog size (968px x 90vh) that still shows as a pop-up over the page.
 * The rendered payload, the Mermaid source (for the theme switch) and the theme the page shows
 * travel in the modal context; if the bridge rejects that, retry without them and the modal falls
 * back to reading the macro config. `origin` (this macro's localId) comes back with each theme the
 * reader picks, so only this diagram follows it.
 */
function createFullscreenOpener({ payload, caption, source, pageTheme, origin, onClose }) {
    let opening = false;
    const open = (full) => new Modal({
        size: 'xlarge',
        closeOnEscape: true,
        closeOnOverlayClick: true,
        onClose,
        context: full
            ? { mode: FULLSCREEN_MODE, diagram: payload, caption, source, pageTheme, origin }
            : { mode: FULLSCREEN_MODE, caption, pageTheme, origin },
    }).open();

    return async () => {
        if (opening) {
            return;
        }
        opening = true;
        try {
            await open(true);
        } catch (error) {
            console.warn('Full-screen view: opening with the diagram in context failed, retrying from macro config.', error);
            try {
                await open(false);
            } catch (retryError) {
                console.error('Full-screen view could not be opened.', retryError);
            }
        } finally {
            opening = false;
        }
    };
}

function addFullscreenControl(actions, diagramElement, openFullscreen, isEditing) {
    const tooltip = 'Open diagram to zoom and pan';
    // In the editor a click on the diagram must keep selecting the macro, so there
    // only the expand button opens the pop-up. On the published page both do.
    if (!isEditing) {
        diagramElement.classList.add('mc-clickable');
        diagramElement.title = tooltip;
        diagramElement.addEventListener('click', (event) => {
            // Links inside the diagram (Mermaid `click` directives) keep working.
            if (event.target.closest?.('a')) {
                return;
            }
            openFullscreen();
        });
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mc-expand';
    button.title = tooltip;
    button.setAttribute('aria-label', 'Open diagram in a pop-up to zoom and pan');
    button.innerHTML = EXPAND_ICON;
    button.addEventListener('click', openFullscreen);
    actions.appendChild(button);
}

/**
 * What this frame shows and what it has been told about the page.
 * `config` is the diagram as Mermaid Chart drew it (the web app's version, the source of truth);
 * a theme only ever changes how it is shown, never what is kept in `config`.
 */
const page = {
    config: {},
    isEditing: false,
    pageId: '',
    // This macro on the page (Forge context localId): themes are picked, shown and saved per macro.
    localId: '',
    // Content properties of the page the macro is on (pageThemes.js), '' when it is not on a page.
    propertiesPath: '',
    // False for an anonymous reader: no Confluence account, so nothing can be saved for them.
    signedIn: false,
    // Theme saved for this diagram, '' when the page shows Mermaid Chart's own look.
    savedTheme: '',
    // The latest theme picked in full screen since the pop-up opened.
    pickedTheme: '',
    toast: null,
    sync: null,
};
let themeRequest = 0;

function renderMacro(config, isEditing, themeId = '') {
    const imageContainer = document.getElementById('image');
    if (config.caption) {
        document.getElementById('caption').innerText = config.caption;
    }
    imageContainer.style.width = `${resolveSizeWidth(config.size)}px`;
    const diagram = createDiagramFromConfig(config);
    if (!diagram) {
        return;
    }
    // The buttons sit in a row above the diagram, so they never cover it.
    const actions = document.createElement('div');
    actions.className = 'mc-actions';
    imageContainer.replaceChildren(actions, diagram.element);
    addShareControl(actions, config);
    addFullscreenControl(
        actions,
        diagram.element,
        createFullscreenOpener({
            payload: diagram.payload,
            caption: config.caption,
            source: config.mcSourceCode,
            pageTheme: themeId,
            origin: page.localId,
            onClose: onFullscreenClosed,
        }),
        isEditing,
    );
}

/**
 * "Share" in the row above the diagram: copies the Mermaid Chart link. Export and Theme are in the
 * full-screen view. Works for readers who can only view the page. The row also holds the short
 * message about saving a theme (page.toast).
 */
function addShareControl(actions, config) {
    const toastEl = document.createElement('p');
    toastEl.className = 'mc-tool-toast';
    page.toast = createToast(toastEl);
    actions.appendChild(toastEl);
    const shareButton = createShareControl({
        documentID: config.documentID,
        className: 'mc-tool',
        // Icon only, like the expand button next to it; "Share" stays as its accessible name.
        withLabel: false,
        toast: page.toast,
    });
    if (shareButton) {
        actions.appendChild(shareButton);
    }
}

/** Shows the diagram as Mermaid Chart drew it, with the source it was drawn from (after a Sync). */
function showWebAppDiagram(svg, code) {
    page.config = { ...page.config, diagramCode: svg, mcSourceCode: code ?? page.config.mcSourceCode };
    page.savedTheme = '';
    page.pickedTheme = '';
    themeCache.write('');
    showWebAppLook();
}

/** The diagram as saved (Mermaid Chart's own look), without any theme. */
function showWebAppLook() {
    themeRequest += 1;
    setDarkFrame(false);
    renderMacro(page.config, page.isEditing);
    page.sync?.place();
}

/**
 * A dark theme gets a dark macro: the whole frame, not only the diagram's box, which is usually
 * narrower than the macro (Mermaid caps the SVG at its natural width).
 */
function setDarkFrame(dark) {
    document.documentElement.classList.toggle('mc-page-dark', dark);
}

/**
 * Redraws the diagram on the page in `themeId` from its Mermaid source. Only the view changes:
 * `page.config` keeps the web app's version, and if drawing fails the page stays as it was.
 * @param {{ hideWhileLoading?: boolean }} [options] hide the diagram until the new theme is ready,
 *   so a page that opens with a saved theme does not flash Mermaid Chart's look first
 */
async function showPageTheme(themeId, { hideWhileLoading = false } = {}) {
    const source = page.config.mcSourceCode;
    if (!isKnownTheme(themeId) || typeof source !== 'string' || !source.trim()) {
        return;
    }
    const request = (themeRequest += 1);
    const imageContainer = document.getElementById('image');
    imageContainer.classList.toggle('is-theming-page', hideWhileLoading);
    try {
        const svg = await renderThemed(source, themeId);
        if (request === themeRequest) {
            setDarkFrame(isDarkTheme(themeId));
            renderMacro({ ...page.config, diagramCode: svg }, page.isEditing, themeId);
            page.sync?.place();
        }
    } catch (error) {
        console.error({ err: error.message, theme: themeId }, 'Showing the theme on the page failed');
    } finally {
        if (request === themeRequest) {
            imageContainer.classList.remove('is-theming-page');
        }
    }
}

// A successful save says nothing: the diagram already shows the theme. Only problems are reported.
const THEME_SAVE_MESSAGES = {
    'no-access': 'Theme changed for you only. You need edit access to save it to the page.',
    error: "Couldn't save the theme for this diagram.",
};

/**
 * Saves the theme picked in full screen for this diagram (people who can edit the page), so it is
 * still there after a reload, until the next Sync or save from the editor.
 */
async function saveThemeToPage(themeId) {
    let outcome;
    try {
        outcome = await savePageTheme({
            path: page.propertiesPath,
            localId: page.localId,
            version: diagramVersion(page.config),
            theme: themeId,
        });
    } catch (error) {
        console.warn({ err: error.message }, 'Saving the diagram theme failed');
        outcome = 'error';
    }
    if (outcome === 'saved') {
        page.savedTheme = themeId;
        themeCache.write(themeId);
        return;
    }
    page.toast?.show(THEME_SAVE_MESSAGES[outcome] ?? THEME_SAVE_MESSAGES.error, { error: true });
}

/**
 * The full-screen pop-up has closed: keep the last theme the reader picked in it. One save per
 * visit, not one per click. Works on the published page and in the page editor.
 */
function onFullscreenClosed() {
    const themeId = page.pickedTheme;
    page.pickedTheme = '';
    if (!themeId || themeId === page.savedTheme || !page.propertiesPath || !page.localId) {
        return;
    }
    if (page.signedIn) {
        saveThemeToPage(themeId);
    } else {
        page.toast?.show(THEME_SAVE_MESSAGES['no-access'], { error: true });
    }
}

/** Last theme seen for this diagram, so a reload can hide the diagram until that theme is drawn. */
const themeCache = {
    key: () => `mc-diagram-theme:${page.localId}`,
    read() {
        try {
            const cached = JSON.parse(localStorage.getItem(this.key()) || 'null');
            return cached?.version === diagramVersion(page.config) && isKnownTheme(cached.theme) ? cached.theme : '';
        } catch {
            return '';
        }
    },
    write(themeId) {
        try {
            if (themeId) {
                localStorage.setItem(this.key(), JSON.stringify({ theme: themeId, version: diagramVersion(page.config) }));
            } else {
                localStorage.removeItem(this.key());
            }
        } catch {
            // Storage is blocked in this frame: the next reload just shows the theme a moment later.
        }
    },
};

/**
 * On load: show the theme saved for this diagram. The saved diagram shows at once; when the last
 * visit had a theme, it stays hidden until the theme is drawn, so Mermaid Chart's look doesn't flash.
 */
async function restoreSavedTheme() {
    if (!page.localId || !page.config.mcSourceCode) {
        return;
    }
    const cached = themeCache.read();
    if (cached) {
        showPageTheme(cached, { hideWhileLoading: true });
    }
    let saved = '';
    try {
        saved = await loadPageTheme({
            path: page.propertiesPath,
            localId: page.localId,
            version: diagramVersion(page.config),
        });
    } catch (error) {
        // An anonymous reader may not be allowed to read page properties: keep what is shown.
        console.warn({ err: error.message }, 'Reading the saved diagram theme failed');
        return;
    }
    // A theme picked in full screen meanwhile wins.
    if (page.pickedTheme) {
        return;
    }
    page.savedTheme = saved;
    themeCache.write(saved);
    if (saved && saved !== cached) {
        showPageTheme(saved);
    } else if (!saved && cached) {
        showWebAppLook();
    }
}

const { extension = {}, accountId, theme, localId } = await view.getContext();
if (extension.modal?.mode === FULLSCREEN_MODE) {
    renderFullscreen(extension, { theme });
} else {
    page.config = extension.config || {};
    page.isEditing = extension.isEditing === true;
    page.signedIn = Boolean(accountId);
    page.localId = typeof localId === 'string' ? localId : '';
    page.propertiesPath = propertiesPath(extension.content);
    // Sync updates the published page, so it is not offered while the page is being edited.
    page.pageId = extension.content?.type === 'page' ? String(extension.content.id) : '';
    renderMacro(page.config, page.isEditing);
    restoreSavedTheme();
    // Each theme the reader picks in this diagram's full-screen pop-up shows on the page straight
    // away. Every Mermaid macro on the page hears the event: only the one that opened the pop-up acts.
    events
        .on(THEME_PICKED_EVENT, (message) => {
            const themeId = message?.themeId;
            if (page.localId && message?.origin === page.localId && isKnownTheme(themeId)) {
                page.pickedTheme = themeId;
                showPageTheme(themeId);
            }
        })
        .catch((error) => console.warn({ err: error?.message }, 'Could not listen for theme changes'));
    if (accountId && page.config.documentID && !page.isEditing && page.pageId) {
        page.sync = addSyncControl({
            container: document.getElementById('image'),
            documentID: page.config.documentID,
            pageId: page.pageId,
            // The web app is the source of truth: Sync brings its diagram back, without any saved theme.
            render: showWebAppDiagram,
        });
    }
}
