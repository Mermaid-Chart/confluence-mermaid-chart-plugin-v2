import { events, view, Modal, requestConfluence } from '@forge/bridge';
import { getMacroContent, updateMacro } from '@forge/confluence-bridge';
import { IMAGE_SIZES } from '../../../shared/js/constatnts.js';
import DOMPurify from '../../../shared/vendor/dompurify/purify.es.mjs';
import { installSvgSanitizer } from '../../../shared/js/imageUtils.js';
import { createDiagramElement, createDiagramFromConfig } from '../../../shared/js/diagramMount.js';
import { isKnownTheme } from '../../../shared/js/themes.js';
import { EDIT_FROM_PAGE_MODE, editorModalConfig } from '../../../shared/js/editorModal.js';
import { isAutoSyncOn, withMacroConfig } from '../../../shared/js/macroAdf.js';
import { FULLSCREEN_MODE, THEME_PICKED_EVENT, renderFullscreen } from './fullscreen.js';
import { createInlineView } from './inlineView.js';
import { addSyncControl } from './sync.js';
import { addSettingsControl, sizeName } from './settings.js';
import { encodeDiagram, saveDiagramToPage } from '../../../utils/confluencePage.js';
import { recentMacroKey } from '../../../utils/frameUrl.js';
import { remoteInvoke } from '../editor/remote.js';
import analytics from '../editor/analytics.js';
import { diagramVersion, loadPageTheme, propertiesPath, savePageTheme } from './pageThemes.js';
import { isDarkTheme, preloadTheming, renderDiagram, renderThemed, sourceTitle } from './theme.js';
import '../../../shared/css/general.css';
import './viewer.css';
import './fullscreen.css';

installSvgSanitizer(DOMPurify);

// A theme picked on the page is saved once the reader has stopped picking for this long: one save
// for a run of picks, not one per click.
const THEME_SAVE_DELAY_MS = 1500;

function resolveSizeWidth(size) {
    const key = size && IMAGE_SIZES[size] ? size : 'Medium';
    return (IMAGE_SIZES[key] || IMAGE_SIZES.Medium || IMAGE_SIZES.Small).width;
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
    // Sync is offered (signed in, diagram from Mermaid Chart, on a published page or in the page editor).
    canSync: false,
    // Theme saved for this diagram, '' when the page shows Mermaid Chart's own look.
    savedTheme: '',
    // The latest theme the reader picked (on the page or in full screen) that is not saved yet.
    pickedTheme: '',
    // What is on screen: its payload and theme go to the full-screen pop-up as they are.
    shown: { payload: '', themeId: '' },
    view: null,
    toast: null,
    // Sync for this diagram (sync.js), null when it isn't offered.
    sync: null,
    // Global auto-sync of whoever added the diagram ({ accountId, autoSync, at }), null when unknown.
    owner: null,
    saveTimer: 0,
};
let themeRequest = 0;

/**
 * Opens this same viewer resource in a pop-up modal (no extra manifest resource), showing the
 * diagram as it is on the page right now. 'xlarge' is Forge's largest dialog size (968px x 90vh)
 * that still shows as a pop-up over the page. The rendered payload, the Mermaid source (for the
 * theme switch) and the theme the page shows travel in the modal context; if the bridge rejects
 * that, retry without them and the modal falls back to reading the macro config. `origin` (this
 * macro's localId) comes back with each theme the reader picks, so only this diagram follows it.
 */
function createFullscreenOpener() {
    let opening = false;
    const open = (full) => {
        const common = {
            mode: FULLSCREEN_MODE,
            caption: page.config.caption,
            pageTheme: page.shown.themeId,
            origin: page.localId,
            // For Share in full screen.
            documentID: page.config.documentID,
        };
        return new Modal({
            size: 'xlarge',
            closeOnEscape: true,
            closeOnOverlayClick: true,
            onClose: onFullscreenClosed,
            context: full ? { ...common, diagram: page.shown.payload, source: page.config.mcSourceCode } : common,
        }).open();
    };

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

/**
 * "Edit": the Mermaid editor inside Confluence (the macro's editor resource in a full-screen modal),
 * never the web app in a tab. Confluence has no supported way for an app to open the macro's own
 * config dialog, so this modal stands in for it. When the diagram is saved there:
 * - page editor: the new config is written into this macro in the draft (saveToDraft);
 * - published page: Sync saves the diagram from Mermaid Chart into the page and shows it.
 * @returns {Promise<boolean>}
 */
async function openEditor() {
    await new Modal({
        resource: 'editor',
        size: 'fullscreen',
        // Escape is for the editor (closing its menus), not for leaving it.
        closeOnEscape: false,
        closeOnOverlayClick: false,
        context: { mode: EDIT_FROM_PAGE_MODE, config: editorModalConfig(page.config) },
        onClose: (payload) => {
            if (!payload?.saved) {
                return;
            }
            // A new macro here is "Recent Mermaid diagram" that fell back to the editor.
            const trackSaved = page.config.documentID ? analytics.trackDiagramEdit : analytics.trackDiagramInsert;
            const props = {
                command: page.config.documentID ? 'editDiagram' : 'recentMermaidDiagram',
                trigger: page.config.documentID ? 'saveDiagram' : 'insertDiagram',
                source: page.isEditing ? 'editPage' : 'publishedPage',
                size: payload.config?.size,
                hasCaption: Boolean(payload.config?.caption),
                diagramID: payload.config?.documentID,
            };
            if (page.isEditing) {
                saveToDraft(payload.config).then((saved) => saved && trackSaved(props));
            } else {
                trackSaved(props);
                page.sync?.({ trigger: 'saveDiagram' });
            }
        },
    }).open();
    return true;
}

/**
 * Writes a new diagram (from the editor, or Sync) into this macro in the page being edited, as
 * Confluence's macro editor would (getMacroContent / updateMacro work only in edit mode), then shows
 * it. Settings the editor doesn't send (auto-sync) are kept. `announce`: say so in a toast (Sync
 * says it in its own message).
 * @returns {Promise<boolean>} false when it could not be saved
 */
async function saveToDraft(changes, { announce = true } = {}) {
    const config = { ...page.config, ...changes };
    try {
        if (!changes?.diagramCode) {
            throw new Error('The editor sent no diagram');
        }
        await writeDraft(config);
    } catch (error) {
        console.error({ err: error?.message }, 'Saving the edited diagram into the page failed');
        // Sync (announce false) reports the failure in its own message and on its button.
        if (announce) {
            page.toast?.show("Couldn't save the diagram into this page. Please try again.", { error: true, ms: 6000 });
        }
        return false;
    }
    if (page.view) {
        showSavedConfig(config);
    } else {
        // A new macro (Recent Mermaid diagram falling back to Create) has nothing on screen yet.
        page.config = config;
        mountPage();
    }
    if (announce) {
        page.toast?.show('Diagram updated');
    }
    return true;
}

/**
 * "Recent Mermaid diagram" is inserted with no dialog: the diagram edited last in Mermaid Chart
 * (the list is newest first) is drawn here, as Sync draws it, and written into this macro in the
 * draft. With none, or when it can't be added, the editor opens on Create instead.
 */
async function insertRecentDiagram() {
    const image = document.getElementById('image');
    image.innerHTML = '<div class="recent-loading" role="status">Adding your recent Mermaid diagram…</div>';
    try {
        const list = await remoteInvoke('/forge/diagrams');
        const item = list?.status === 'ok' ? list.diagrams?.[0] : undefined;
        const latest = item
            ? await remoteInvoke(`/forge/sync?${new URLSearchParams({ documentID: item.documentID })}`, { method: 'POST' })
            : undefined;
        if (latest?.status === 'synced') {
            const svg = await renderDiagram(latest.code, { theme: latest.theme, positions: latest.positions });
            const diagramCode = encodeDiagram(svg, latest.code);
            if (diagramCode) {
                // As the Insert search adds a diagram: Large, captioned with its title.
                const config = {
                    ...page.config,
                    documentID: item.documentID,
                    projectID: item.projectID,
                    major: item.major,
                    minor: item.minor,
                    caption: item.title,
                    size: 'Large',
                    diagramCode,
                    mcSourceCode: latest.code,
                    mcUpdatedAt: latest.mcUpdatedAt,
                    mcDiagramType: 'unknown',
                    updatedAt: String(Date.now()),
                };
                await writeDraft(config);
                // The command adds it itself: no dialog, no button.
                analytics.trackDiagramInsert({
                    command: 'recentMermaidDiagram',
                    trigger: 'recentMermaidDiagram',
                    source: 'editPage',
                    size: config.size,
                    hasCaption: Boolean(config.caption),
                    diagramID: config.documentID,
                });
                image.innerHTML = '';
                page.config = config;
                mountPage();
                return;
            }
        }
    } catch (error) {
        console.error({ err: error?.message }, 'Adding the recent diagram failed');
    }
    image.innerHTML = '';
    await openEditor();
}

/** Writes `config` as this macro's whole config in the page being edited (edit mode only). */
async function writeDraft(config) {
    const { data } = await getMacroContent();
    const node = withMacroConfig(JSON.parse(data), config);
    if (!(await updateMacro({ data: JSON.stringify(node) }))) {
        throw new Error('Confluence did not update the macro');
    }
}

const SETTINGS_PROBLEMS = {
    'no-page-access': 'You need permission to edit this page to change these settings.',
    'not-on-page': "This diagram isn't on the published page yet. Publish the page, then try again.",
    'untitled-page': 'Give this page a title and publish it, then try again.',
};

/**
 * Saves the Settings panel's size, caption and auto-sync for this diagram: into the draft in the
 * page editor, into the page otherwise. The diagram and any theme on screen stay as they are.
 * @returns {Promise<string>} '' when saved, otherwise what to tell the reader
 */
/** The global auto-sync of the user who added this diagram, or null (none recorded, or not readable). */
async function loadOwnerAutoSync(accountId) {
    if (!accountId) {
        return null;
    }
    try {
        const setting = await remoteInvoke(`/forge/auto-sync?${new URLSearchParams({ owner: accountId })}`);
        return typeof setting.autoSync === 'boolean' ? { accountId, ...setting } : null;
    } catch (error) {
        console.warn({ err: error?.message }, "Reading the owner's auto-sync failed");
        return null;
    }
}

async function saveSettings(input) {
    // A switch changed here is newer than the owner's global one, so the diagram follows it from now on.
    const autoSyncAt = input.autoSync === isAutoSyncOn(page.config, page.owner) ? page.config.autoSyncAt : String(Date.now());
    const settings = autoSyncAt ? { ...input, autoSyncAt } : input;
    try {
        if (page.isEditing) {
            await writeDraft({ ...page.config, ...settings });
        } else {
            const query = new URLSearchParams({
                pageId: page.pageId,
                localId: page.localId,
                documentID: page.config.documentID ?? '',
                size: settings.size,
                caption: settings.caption,
                autoSync: String(settings.autoSync),
                autoSyncAt: settings.autoSyncAt ?? '',
            });
            const { status } = await remoteInvoke(`/forge/settings?${query}`, { method: 'POST' });
            if (status !== 'saved' && status !== 'unchanged') {
                return SETTINGS_PROBLEMS[status] ?? "Couldn't save the settings. Please try again.";
            }
        }
    } catch (error) {
        console.error({ err: error?.message }, 'Saving the diagram settings failed');
        return "Couldn't save the settings. Please try again.";
    }
    const changedSettings = [
        settings.size !== sizeName(page.config.size) && 'size',
        settings.caption !== (page.config.caption || '') && 'caption',
        settings.autoSync !== isAutoSyncOn(page.config, page.owner) && 'autoSync',
    ].filter(Boolean);
    if (changedSettings.length) {
        analytics.trackDiagramSettingsChanged({
            source: page.isEditing ? 'editPage' : 'publishedPage',
            changedSettings,
            size: settings.size,
            hasCaption: Boolean(settings.caption),
            autoSync: settings.autoSync,
            diagramID: page.config.documentID,
        });
    }
    page.config = { ...page.config, ...settings };
    document.getElementById('caption').innerText = settings.caption;
    page.view.setMaxFitWidth(resolveSizeWidth(settings.size));
    return '';
}

/**
 * Sync's latest diagram from Mermaid Chart: drawn here from its code as Mermaid Chart's editor draws
 * it, then saved (into the draft in the page editor, into the page otherwise) and shown. Code with an
 * error is neither saved nor shown: the page keeps its last working diagram.
 * @returns {Promise<string>} what Sync reports (sync.js `render`)
 */
async function showSyncResult(result, { auto }) {
    let svg;
    try {
        svg = await renderDiagram(result.code, { theme: result.theme, positions: result.positions });
    } catch (error) {
        console.warn({ err: error?.message }, 'The latest diagram in Mermaid Chart has an error');
        return 'invalid';
    }
    if (page.isEditing) {
        const diagramCode = encodeDiagram(svg, result.code);
        if (!diagramCode) {
            return 'too-large';
        }
        const changes = { diagramCode, mcSourceCode: result.code, mcUpdatedAt: result.mcUpdatedAt, updatedAt: String(Date.now()) };
        return (await saveToDraft(changes, { announce: false })) ? 'updated' : 'error';
    }
    // The time written into the macro's updatedAt: the page shows it as "Updated …" straight away.
    const updatedAt = String(Date.now());
    const saved = await saveDiagramToPage({
        apiBaseUrl: '',
        pageId: page.pageId,
        documentID: page.config.documentID,
        code: result.code,
        svg,
        mcUpdatedAt: result.mcUpdatedAt,
        auto,
        owner: page.owner,
        fetchImpl: requestConfluence,
        now: () => updatedAt,
    });
    if (saved === 'saved' || saved === 'no-page-access') {
        // No page access: the reader sees the latest, but it isn't saved.
        showWebAppDiagram(svg, result.code, saved === 'saved' ? updatedAt : undefined);
        page.config.mcUpdatedAt = result.mcUpdatedAt;
        return saved === 'saved' ? 'updated' : 'unsaved';
    }
    return saved;
}

const hasSource = () => typeof page.config.mcSourceCode === 'string' && page.config.mcSourceCode.trim() !== '';

/** Builds the diagram's box, bars and messages once; returns false when there is no diagram to show. */
function mountPage() {
    const imageContainer = document.getElementById('image');
    if (page.config.caption) {
        document.getElementById('caption').innerText = page.config.caption;
    }
    const diagram = createDiagramFromConfig(page.config);
    if (!diagram) {
        return false;
    }
    page.view = createInlineView({
        container: imageContainer,
        // The box spans the macro; the size setting (e.g. Medium = 400px) only caps how wide the
        // diagram is drawn when fitted, as the page has always shown it.
        maxFitWidth: resolveSizeWidth(page.config.size),
        documentID: page.config.documentID,
        // Where Share is, for analytics.
        source: page.isEditing ? 'editPage' : 'publishedPage',
        // "Edit" beside Share: in the page editor, and on the published page for people who can
        // save the diagram into it (the same people as Sync). Anonymous readers get no Edit.
        openEditor: page.isEditing || page.canSync ? openEditor : undefined,
        canTheme: hasSource(),
        openFullscreen: createFullscreenOpener(),
        onPickTheme: pickThemeOnPage,
        // The first theme pick should not wait for the ~3 MB theme renderer: load it on the way there.
        onThemeIntent: () => {
            if (hasSource()) {
                preloadTheming(page.config.mcSourceCode);
            }
        },
        exportNames: () => [page.config.caption, sourceTitle(page.config.mcSourceCode)],
    });
    page.toast = page.view.toast;
    page.view.setUpdatedAt(page.config.updatedAt);
    showDiagram(diagram, '');
    return true;
}

/** Puts a rendering on screen (zoom is kept) and remembers it for the full-screen pop-up. */
function showDiagram(diagram, themeId) {
    page.shown = { payload: diagram.payload, themeId };
    page.view.show(diagram, { dark: isDarkTheme(themeId) });
    page.view.setTheme(themeId);
}

/** Shows the diagram as Mermaid Chart drew it, with the source it was drawn from (after a Sync). */
function showWebAppDiagram(svg, code, updatedAt) {
    showSavedConfig({
        diagramCode: svg,
        mcSourceCode: code ?? page.config.mcSourceCode,
        updatedAt: updatedAt ?? page.config.updatedAt,
    });
}

/**
 * Shows a newly saved diagram (Sync, or Edit in the page editor) in Mermaid Chart's own look: a
 * saved theme belongs to the previous version.
 */
function showSavedConfig(changes) {
    page.config = { ...page.config, ...changes };
    clearTimeout(page.saveTimer);
    page.savedTheme = '';
    page.pickedTheme = '';
    themeCache.write('');
    page.view.setUpdatedAt(page.config.updatedAt);
    showWebAppLook();
}

/** The diagram as saved (Mermaid Chart's own look), without any theme. */
function showWebAppLook() {
    themeRequest += 1;
    const diagram = createDiagramFromConfig(page.config);
    if (diagram) {
        showDiagram(diagram, '');
    }
}

/**
 * Redraws the diagram on the page in `themeId` from its Mermaid source. Only the view changes:
 * `page.config` keeps the web app's version, and if drawing fails the page stays as it was.
 * @param {{ hideWhileLoading?: boolean }} [options] hide the diagram until the new theme is ready,
 *   so a page that opens with a saved theme does not flash Mermaid Chart's look first
 * @returns {Promise<'shown' | 'superseded' | 'failed'>} 'superseded': a later request won
 */
async function showPageTheme(themeId, { hideWhileLoading = false } = {}) {
    if (!isKnownTheme(themeId) || !hasSource()) {
        return 'failed';
    }
    const request = (themeRequest += 1);
    const imageContainer = document.getElementById('image');
    imageContainer.classList.toggle('is-theming-page', hideWhileLoading);
    try {
        const svg = await renderThemed(page.config.mcSourceCode, themeId);
        if (request !== themeRequest) {
            return 'superseded';
        }
        const themed = createDiagramElement(svg);
        if (!themed) {
            throw new Error('The themed diagram could not be mounted.');
        }
        showDiagram({ ...themed, payload: svg }, themeId);
        return 'shown';
    } catch (error) {
        console.error({ err: error.message, theme: themeId }, 'Showing the theme on the page failed');
        return request === themeRequest ? 'failed' : 'superseded';
    } finally {
        if (request === themeRequest) {
            imageContainer.classList.remove('is-theming-page');
        }
    }
}

/** A theme picked in the Theme menu on the page: show it, and save it once the reader settles. */
async function pickThemeOnPage(themeId) {
    page.pickedTheme = themeId;
    const outcome = await showPageTheme(themeId);
    if (outcome === 'failed') {
        page.view.setTheme(page.shown.themeId);
        page.toast?.show("Couldn't apply that theme to this diagram", { error: true });
        return;
    }
    if (outcome === 'shown') {
        clearTimeout(page.saveTimer);
        page.saveTimer = setTimeout(keepPickedTheme, THEME_SAVE_DELAY_MS);
    }
}

// A successful save says nothing: the diagram already shows the theme. Only problems are reported.
const THEME_SAVE_MESSAGES = {
    'no-access': 'Theme changed for you only. You need edit access to save it to the page.',
    error: "Couldn't save the theme for this diagram.",
};

/**
 * Saves the picked theme for this diagram (people who can edit the page), so it is still there
 * after a reload, until the next Sync or save from the editor.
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
 * Keeps the last theme the reader picked: after a pause on the page, or when the full-screen pop-up
 * closes. Works on the published page and in the page editor.
 */
function keepPickedTheme() {
    clearTimeout(page.saveTimer);
    page.saveTimer = 0;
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

const onFullscreenClosed = keepPickedTheme;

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
    if (!page.localId || !hasSource()) {
        return;
    }
    const cached = themeCache.read();
    if (cached) {
        showPageTheme(cached, { hideWhileLoading: true });
    }
    const version = diagramVersion(page.config);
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
    // A theme picked meanwhile wins, and a diagram synced meanwhile has no saved theme.
    if (page.pickedTheme || diagramVersion(page.config) !== version) {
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

const { extension = {}, accountId, theme, localId, moduleKey } = await view.getContext();
if (extension.modal?.mode === FULLSCREEN_MODE) {
    renderFullscreen(extension, { theme });
} else {
    page.config = extension.config || {};
    page.isEditing = extension.isEditing === true;
    page.signedIn = Boolean(accountId);
    page.localId = typeof localId === 'string' ? localId : '';
    page.propertiesPath = propertiesPath(extension.content);
    page.pageId = extension.content?.type === 'page' ? String(extension.content.id) : '';
    // In the page editor Sync updates the draft; on a published page it saves into the page.
    page.canSync = Boolean(accountId && page.config.documentID && (page.isEditing || page.pageId));
    if (page.isEditing && !page.config.documentID && moduleKey === recentMacroKey) {
        insertRecentDiagram().catch((error) => console.error({ err: error?.message }, 'Opening the editor failed'));
    } else if (mountPage()) {
        restoreSavedTheme();
        // Each theme the reader picks in this diagram's full-screen pop-up shows on the page straight
        // away. Every Mermaid macro on the page hears the event: only the one that opened the pop-up acts.
        events
            .on(THEME_PICKED_EVENT, (message) => {
                const themeId = message?.themeId;
                if (page.localId && message?.origin === page.localId && isKnownTheme(themeId)) {
                    clearTimeout(page.saveTimer);
                    page.pickedTheme = themeId;
                    showPageTheme(themeId);
                }
            })
            .catch((error) => console.warn({ err: error?.message }, 'Could not listen for theme changes'));
        // A theme picked just before the reader leaves is still saved.
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden' && page.saveTimer) {
                keepPickedTheme();
            }
        });
        const ownerLoaded = loadOwnerAutoSync(page.config.ownerAccountId).then((owner) => {
            page.owner = owner;
        });
        if (page.canSync) {
            page.sync = addSyncControl({
                slot: page.view.slots.sync,
                status: page.view.slots.status,
                documentID: page.config.documentID,
                pageId: page.pageId,
                draft: page.isEditing,
                getSince: () => page.config.mcUpdatedAt ?? '',
                // The web app is the source of truth: Sync brings its diagram back, without any saved theme.
                render: showSyncResult,
            }).sync;
            // Once per page load, unless turned off (this diagram's Settings, or its owner's global switch
            // in Mermaid Chart, whichever changed last). An unchanged diagram is left as it is.
            ownerLoaded.then(() => {
                if (isAutoSyncOn(page.config, page.owner)) {
                    page.sync({ auto: true });
                }
            });
        }
        // Settings, next to Sync: for the same people as Edit.
        if (page.isEditing || page.canSync) {
            addSettingsControl({
                slot: page.view.slots.settings,
                host: page.view.slots.panel,
                getConfig: () => page.config,
                showAutoSync: Boolean(page.config.documentID),
                getAutoSync: () => isAutoSyncOn(page.config, page.owner),
                save: saveSettings,
                openEditor,
            });
        }
    }
}
