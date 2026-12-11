/**
 * Keeps the theme a reader picked in full screen for one diagram, so the diagram on the page still
 * shows it after a reload.
 *
 * Where: a content property of the page (one JSON value for the whole page, outside the page body),
 * keyed by the macro's localId, so only that diagram changes. Unlike the macro config it can be
 * written while the page is open in the editor, and it adds no page version.
 *
 * Until when: each entry records the diagram version it was picked for (`updatedAt`, which every
 * Sync and every save from the editor changes). After a Sync or an editor save the entry no longer
 * matches and the page shows the diagram as Mermaid Chart draws it again: the web app is the source
 * of truth.
 *
 * Read and written in the browser as the current user (Forge requestConfluence, scopes
 * read:page:confluence / write:page:confluence). Only people who can edit the page can save.
 */
import { requestConfluence } from '@forge/bridge';
import { isKnownTheme } from '../../../shared/js/themes.js';

export const PROPERTY_KEY = 'mermaid-chart-diagram-themes';
// The property is one JSON value for the page; entries of diagrams removed from it are dropped
// oldest first once there are this many.
const MAX_ENTRIES = 200;
const COLLECTIONS = { page: 'pages', blogpost: 'blogposts' };

/** 32-bit FNV-1a, for a short stand-in when a macro has no updatedAt (saved by an old version). */
function hash(text) {
    let value = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        value ^= text.charCodeAt(i);
        value = Math.imul(value, 0x01000193);
    }
    return (value >>> 0).toString(36);
}

/** Identifies the diagram as it was last saved or synced: a new save or Sync gives a new value. */
export function diagramVersion(config = {}) {
    return config.updatedAt
        ? `u${config.updatedAt}`
        : `h${hash(`${config.diagramCode ?? ''}\n${config.mcSourceCode ?? ''}`)}`;
}

/** REST path of the content properties of the page (or blog post) the macro is on; '' if none. */
export function propertiesPath(content) {
    const collection = COLLECTIONS[content?.type];
    const id = String(content?.id ?? '');
    return collection && /^\d+$/.test(id) ? `/wiki/api/v2/${collection}/${id}/properties` : '';
}

function failure(message, status) {
    const error = new Error(`${message} (${status})`);
    error.status = status;
    return error;
}

async function readProperty(path) {
    const response = await requestConfluence(`${path}?key=${encodeURIComponent(PROPERTY_KEY)}`, {
        headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
        throw failure('Reading diagram themes failed', response.status);
    }
    const body = await response.json();
    const property = body?.results?.find?.((result) => result.key === PROPERTY_KEY);
    if (!property) {
        return null;
    }
    return { id: property.id, version: property.version?.number ?? 1, value: property.value ?? {} };
}

/**
 * The theme saved for this diagram, or '' (none, or saved for an older version of the diagram).
 * @param {{ path: string, localId: string, version: string }} target
 */
export async function loadPageTheme({ path, localId, version }) {
    if (!path || !localId) {
        return '';
    }
    const property = await readProperty(path);
    const entry = property?.value?.diagrams?.[localId];
    return entry && entry.version === version && isKnownTheme(entry.theme) ? entry.theme : '';
}

function withEntry(value, localId, entry) {
    const diagrams = { ...(value?.diagrams ?? {}), [localId]: entry };
    const kept = Object.entries(diagrams)
        .sort(([, a], [, b]) => (b?.savedAt ?? 0) - (a?.savedAt ?? 0))
        .slice(0, MAX_ENTRIES);
    return { ...value, diagrams: Object.fromEntries(kept) };
}

/**
 * Saves `theme` for this diagram.
 * @param {{ path: string, localId: string, version: string, theme: string }} target
 * @returns {Promise<'saved' | 'no-access' | 'error'>}
 */
export async function savePageTheme({ path, localId, version, theme }) {
    if (!path || !localId || !isKnownTheme(theme)) {
        return 'error';
    }
    // A second try covers someone else saving a theme on this page between our read and write.
    for (let attempt = 0; attempt < 2; attempt += 1) {
        let property;
        try {
            property = await readProperty(path);
        } catch (error) {
            return error.status === 401 || error.status === 403 ? 'no-access' : 'error';
        }
        const value = withEntry(property?.value, localId, { theme, version, savedAt: Date.now() });
        const response = property
            ? await requestConfluence(`${path}/${property.id}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                  body: JSON.stringify({ key: PROPERTY_KEY, value, version: { number: property.version + 1 } }),
              })
            : await requestConfluence(path, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                  body: JSON.stringify({ key: PROPERTY_KEY, value }),
              });
        if (response.ok) {
            return 'saved';
        }
        if (response.status === 401 || response.status === 403) {
            return 'no-access';
        }
        // 409 (or 400 for a stale version): someone saved meanwhile; read again and retry.
        if (response.status !== 409 && response.status !== 400) {
            console.error({ status: response.status }, 'Saving the diagram theme failed');
            return 'error';
        }
    }
    return 'error';
}
