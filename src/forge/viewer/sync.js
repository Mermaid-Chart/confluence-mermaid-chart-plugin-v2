import { router } from '@forge/bridge';
import { remoteInvoke } from '../editor/remote.js';
import './sync.css';

const SYNC_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M13.5 8a5.5 5.5 0 0 1-9.4 3.9M2.5 8a5.5 5.5 0 0 1 9.4-3.9M12.5 1.5v2.6H9.9M3.5 14.5v-2.6h2.6"/></svg>';

const EDIT = 'Edit this page and open the diagram';

/** Shown in normal text; every other status is an error. */
const INFO_STATUSES = new Set(['syncing', 'updated', 'unchanged']);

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
    };
    return messages[status] ?? "Couldn't sync this diagram. Please try again.";
}

/** The backend saves the latest diagram into the published page as a new version. */
function syncOnPage(documentID, pageId) {
    const query = new URLSearchParams({ documentID, pageId });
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
 * Adds a "Sync" button to the diagram of a published page. It fetches the diagram as it is
 * now in Mermaid Chart, saves it into the page and shows it in place. It is not offered while
 * the page is being edited: Confluence's editor bridge can't update this macro there.
 * @param {{
 *   slot: HTMLElement, status: HTMLElement, documentID: string, pageId: string,
 *   render: (svg: string, code: string, updatedAt: string) => void,
 * }} options
 *   `slot` takes the button (in the diagram's bar) and `status` the message (inlineView.js).
 *   `render` shows the new diagram with its Mermaid source and the time it was saved to the page.
 * @returns {{ sync: () => Promise<void> }} `sync` also runs after "Edit" saves in the Mermaid editor.
 */
export function addSyncControl({ slot, status, documentID, pageId, render }) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mc-bar-btn mc-sync';
    button.title = 'Sync with Mermaid Chart';
    button.setAttribute('aria-label', 'Sync');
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

    async function sync() {
        if (button.disabled) {
            return;
        }
        button.disabled = true;
        button.classList.add('is-syncing');
        showNotice('syncing');
        markSyncing();
        try {
            const result = await syncOnPage(documentID, pageId);
            // The reply reached this frame, so it shows the result itself.
            takeRecentSync();
            if (result?.status === 'synced' && typeof result.svg === 'string') {
                // updatedAt is what the backend wrote into the page; an older backend doesn't send it.
                render(result.svg, result.code, String(result.updatedAt ?? Date.now()));
                showNotice('updated');
            } else {
                showNotice(result?.status ?? 'error');
            }
        } catch (error) {
            takeRecentSync();
            console.error({ err: error.message }, 'Sync failed');
            showNotice('error');
        } finally {
            button.disabled = false;
            button.classList.remove('is-syncing');
        }
    }

    button.addEventListener('click', sync);

    // Confluence reloaded this frame after Sync saved the page.
    if (takeRecentSync()) {
        showNotice('updated');
    }
    return { sync };
}
