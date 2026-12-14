import { router } from '@forge/bridge';
import { remoteInvoke } from '../editor/remote.js';
import './sync.css';

const SYNC_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M13.5 8a5.5 5.5 0 0 1-9.4 3.9M2.5 8a5.5 5.5 0 0 1 9.4-3.9M12.5 1.5v2.6H9.9M3.5 14.5v-2.6h2.6"/></svg>';

const EDIT = 'Edit this page and open the diagram';

/** Shown in normal text; every other status is an error. */
const INFO_STATUSES = new Set(['syncing', 'updated', 'unchanged', 'unsaved']);

/**
 * Problems with the reader's own access, not with the diagram: the sync on page load only shows them
 * on the button. Every other problem (deleted, too large) gets a message.
 */
const QUIET_STATUSES = new Set(['signed-out', 'no-access', 'unavailable', 'no-page-access', 'not-on-page', 'error']);

/** The Sync button's hover text (and accessible name) for what the last sync found. */
const BUTTON_STATES = {
    idle: 'Sync with Mermaid Chart',
    syncing: 'Syncing with Mermaid Chart…',
    ok: 'Up to date with Mermaid Chart. Select to sync again.',
    stale: 'This may not be the latest version. Select to sync with Mermaid Chart.',
    unsaved: "Showing the latest version from Mermaid Chart. You can't save it to this page.",
    error: "Couldn't sync this diagram. Select to try again.",
};

/** One-line explanation when the diagram can't be synced. */
function syncMessage(status) {
    const messages = {
        deleted: `This diagram was deleted from Mermaid Chart. ${EDIT} to import the copy saved on this page.`,
        'no-access': `This diagram is in a Mermaid Chart account you can't open. ${EDIT} to ask the owner for access.`,
        unavailable: `This diagram couldn't be loaded from your Mermaid Chart account. ${EDIT} to see why.`,
        'signed-out': 'Sign in to Mermaid Chart to sync this diagram.',
        unchanged: 'This diagram is already up to date.',
        syncing: 'Syncing with Mermaid…',
        updated: 'Diagram updated.',
        'no-page-access': 'You need permission to edit this page to sync this diagram.',
        'untitled-page': 'Give this page a title and publish it, then sync.',
        'not-on-page': "This diagram isn't on the published page yet. Publish the page, then sync.",
        'too-large': `The latest version is too large to save here. ${EDIT} to save a smaller copy.`,
        unsaved: 'Showing the latest version. You need permission to edit this page to save it.',
    };
    return messages[status] ?? "Couldn't sync this diagram. Please try again.";
}

/**
 * The backend fetches the latest diagram and, on a published page, saves it into the page as a new
 * version. Empty options are left out of the query.
 */
function syncOnPage(options) {
    const query = new URLSearchParams(Object.entries(options).filter(([, value]) => value));
    return remoteInvoke(`/forge/sync?${query}`, { method: 'POST' });
}

/**
 * Opens Mermaid Chart sign-in in a new tab, as the editor does, and resolves once the
 * remote has stored the token. Rejects if sign-in is not finished within 10 minutes.
 */
export async function signIn() {
    const init = await remoteInvoke('/forge/editor-init');
    if (init.user) {
        return;
    }
    // Custom UI iframes are sandboxed without allow-popups; window.open is blocked.
    router.open(init.loginURL);
    const deadline = Date.now() + 10 * 60 * 1000;
    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        try {
            await remoteInvoke(`/forge/check_token?state=${encodeURIComponent(init.loginState)}`);
            return;
        } catch {
            // 404 until the user finishes signing in.
        }
    }
    throw new Error('Sign-in was not completed');
}

/**
 * Adds a "Sync" button to the diagram. It fetches the diagram as it is now in Mermaid Chart and
 * shows it in place: on a published page the backend also saves it into the page; in the page
 * editor (`draft`) `render` writes it into the draft.
 * @param {{
 *   slot: HTMLElement, status: HTMLElement, documentID: string, pageId: string, draft: boolean,
 *   getSince: () => string, render: (result: object) => (boolean | void | Promise<boolean | void>),
 * }} options
 *   `slot` takes the button (in the diagram's bar) and `status` the message (inlineView.js).
 *   `getSince`: Mermaid Chart's last-saved time stored on the page (the page-load sync skips an
 *   unchanged diagram). `render` shows the backend's `synced` answer; false when that failed.
 * @returns {{ sync: (options?: { auto?: boolean }) => Promise<void> }} `auto`: the sync on page load,
 *   which only reports the reader's own access problems on the button. `sync` also runs after "Edit"
 *   saves in the Mermaid editor.
 */
export function addSyncControl({ slot, status, documentID, pageId, draft, getSince, render }) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mc-bar-btn mc-sync';
    const setState = (state) => {
        button.dataset.state = state;
        button.title = BUTTON_STATES[state];
        button.setAttribute('aria-label', `Sync. ${BUTTON_STATES[state]}`);
    };
    setState('idle');
    button.innerHTML = SYNC_ICON;

    const notice = document.createElement('p');
    notice.className = 'mc-status-msg mc-sync-notice';
    notice.setAttribute('role', 'status');
    notice.hidden = true;
    slot.appendChild(button);
    status.appendChild(notice);

    // Saving the page can make Confluence reload this frame before Sync's reply arrives, so
    // remember a Sync in progress and let the reloaded frame say the diagram was updated.
    const pendingKey = `mc-sync:${pageId}:${documentID}`;
    const markSyncing = () => {
        try {
            sessionStorage.setItem(pendingKey, String(Date.now()));
        } catch {
            // Storage is blocked in this frame: the reloaded frame just shows no message.
        }
    };
    const takeRecentSync = () => {
        try {
            const startedAt = Number(sessionStorage.getItem(pendingKey));
            sessionStorage.removeItem(pendingKey);
            return startedAt > 0 && Date.now() - startedAt < 60_000;
        } catch {
            return false;
        }
    };

    let hideTimer;
    const showNotice = (status) => {
        clearTimeout(hideTimer);
        notice.textContent = status ? syncMessage(status) : '';
        notice.classList.toggle('is-info', INFO_STATUSES.has(status));
        notice.hidden = !status;
        // Sync takes a few seconds, so say when it worked; the message then clears itself.
        if (status === 'updated') {
            hideTimer = setTimeout(() => showNotice(''), 8000);
        }
        if (status === 'signed-out') {
            const signInLink = document.createElement('button');
            signInLink.type = 'button';
            signInLink.className = 'mc-sync-signin';
            signInLink.textContent = 'Sign in';
            signInLink.addEventListener('click', async () => {
                signInLink.disabled = true;
                try {
                    await signIn();
                    await sync();
                } catch (error) {
                    console.error({ err: error.message }, 'Sign-in failed');
                    showNotice('signed-out');
                }
            });
            notice.append(signInLink);
        }
    };

    // A message goes away on the next click anywhere else; the button's dot keeps the state.
    // `blur`: the click landed on the Confluence page, outside this frame.
    const dismiss = (event) => {
        const onNotice = event.target instanceof Node && notice.contains(event.target);
        if (!notice.hidden && !button.disabled && !onNotice) {
            showNotice('');
        }
    };
    document.addEventListener('pointerdown', dismiss);
    window.addEventListener('blur', dismiss);

    /** Shows what one sync found; returns the button state. */
    async function settle(result, auto) {
        const found = result?.status ?? 'error';
        if (found === 'synced') {
            if ((await render(result)) === false) {
                showNotice('error');
                return 'error';
            }
            if (result.unsaved) {
                if (!auto) {
                    showNotice('unsaved');
                }
                return 'unsaved';
            }
            showNotice('updated');
            return 'ok';
        }
        if (found === 'unchanged') {
            if (!auto) {
                showNotice('unchanged');
            }
            return 'ok';
        }
        if (!auto || !QUIET_STATUSES.has(found)) {
            showNotice(found);
        }
        return QUIET_STATUSES.has(found) ? 'stale' : 'error';
    }

    async function sync({ auto = false } = {}) {
        if (button.disabled) {
            return;
        }
        button.disabled = true;
        button.classList.add('is-syncing');
        setState('syncing');
        if (!auto) {
            showNotice('syncing');
        }
        if (!draft) {
            markSyncing();
        }
        let state = 'error';
        try {
            const result = await syncOnPage({
                documentID,
                pageId,
                since: auto ? getSince() : '',
                draft: draft ? '1' : '',
                auto: auto ? '1' : '',
            });
            // The reply reached this frame, so it shows the result itself.
            takeRecentSync();
            state = await settle(result, auto);
        } catch (error) {
            takeRecentSync();
            console.error({ err: error.message }, 'Sync failed');
            if (!auto) {
                showNotice('error');
            }
        } finally {
            button.disabled = false;
            button.classList.remove('is-syncing');
            setState(state);
        }
    }

    button.addEventListener('click', () => sync());

    // Confluence reloaded this frame after Sync saved the page.
    if (takeRecentSync()) {
        showNotice('updated');
    }
    return { sync };
}
