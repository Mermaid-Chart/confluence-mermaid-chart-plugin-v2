/**
 * Saves into the Confluence page that shows the diagram (a synced diagram, or its settings), so the
 * page keeps it after a reload. The backend calls it with the signed-in user's app token; the
 * viewer calls it with @forge/bridge's requestConfluence as `fetchImpl` (relative URLs, no token:
 * Forge signs those calls as the user).
 */

import { utf8ToBase64 } from '../shared/js/imageUtils.js';
import { applyDiagramToAdf, applySettingsToAdf } from '../shared/js/macroAdf.js';

// The macro config budget the editor keeps to (shared/js/imageUtils.js sizeConfig.maxRequestSize).
export const maxDiagramBytes = 1048576;

/** The SVG as the editor stores it (base64, in diagramCode), or null when it is over the budget. */
export function encodeDiagram(svg, code) {
  const diagramCode = utf8ToBase64(svg);
  return diagramCode.length + code.length > maxDiagramBytes ? null : diagramCode;
}

/**
 * @returns {Promise<'saved' | 'unchanged' | 'not-on-page' | 'no-page-access' | 'untitled-page' | 'too-large' | 'error'>}
 */
export async function saveDiagramToPage({
  apiBaseUrl,
  userToken,
  pageId,
  documentID,
  code,
  svg,
  mcUpdatedAt = '',
  auto = false,
  owner = null,
  fetchImpl = fetch,
  now = Date.now,
}) {
  const diagramCode = encodeDiagram(svg, code);
  if (!diagramCode) {
    return 'too-large';
  }
  return editPageAdf({
    apiBaseUrl,
    userToken,
    pageId,
    message: 'Synced Mermaid Chart diagram',
    fetchImpl,
    edit: (adf) =>
      editStatus(applyDiagramToAdf(adf, documentID, { diagramCode, mcSourceCode: code, updatedAt: String(now()), mcUpdatedAt }, { auto, owner })),
  });
}

/**
 * Saves the diagram's settings (size, caption, auto-sync) into the macro they were opened from.
 * @returns {Promise<'saved' | 'unchanged' | 'not-on-page' | 'no-page-access' | 'untitled-page' | 'error'>}
 */
export function saveSettingsToPage({ apiBaseUrl, userToken, pageId, localId, documentID, settings, fetchImpl = fetch }) {
  return editPageAdf({
    apiBaseUrl,
    userToken,
    pageId,
    message: 'Changed Mermaid diagram settings',
    fetchImpl,
    edit: (adf) => editStatus(applySettingsToAdf(adf, { localId, documentID }, settings)),
  });
}

/** The `edit` status for editPageAdf from what macroAdf matched and changed. */
const editStatus = ({ matched, changed }) => {
  if (!matched) {
    return 'not-on-page';
  }
  return changed ? 'changed' : 'unchanged';
};

/**
 * Reads the published page (or blog post) as ADF, lets `edit` change it in place, and saves
 * it as a new version. `edit` returns 'changed' to save, or any other status to stop and
 * return that status.
 * @returns {Promise<string>} 'saved', the status `edit` returned, 'no-page-access', 'untitled-page' or 'error'
 */
export async function editPageAdf({
  apiBaseUrl,
  userToken,
  pageId,
  contentType = 'page',
  edit,
  message,
  fetchImpl = fetch,
}) {
  if (!/^\d+$/.test(String(pageId ?? ''))) {
    console.error({ pageId }, 'page edit: invalid page id');
    return 'error';
  }
  const collection = contentType === 'blogpost' ? 'blogposts' : 'pages';
  const pageUrl = `${apiBaseUrl}/wiki/api/v2/${collection}/${pageId}`;
  const headers = { Accept: 'application/json', ...(userToken && { Authorization: `Bearer ${userToken}` }) };

  // More tries cover someone publishing the page between our read and write, and the other diagrams
  // on the page syncing on load at the same time.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const pageResponse = await fetchImpl(`${pageUrl}?body-format=atlas_doc_format`, { headers });
    if (pageResponse.status === 403 || pageResponse.status === 404) {
      return 'no-page-access';
    }
    if (!pageResponse.ok) {
      const detail = await Promise.resolve(pageResponse.text?.()).catch(() => '');
      console.error({ status: pageResponse.status, detail: String(detail ?? '').slice(0, 500) }, 'reading the page failed');
      return 'error';
    }
    const page = await pageResponse.json();
    const adf = JSON.parse(page.body?.atlas_doc_format?.value || 'null');
    if (!adf || typeof page.version?.number !== 'number') {
      console.error({ hasAdf: !!adf, version: page.version }, 'page edit: page has no ADF body or version');
      return 'error';
    }

    // Confluence refuses to save a published page without a title (some pages, such as live
    // docs, can be untitled), and we must not rename the user's page.
    if (!String(page.title ?? '').trim()) {
      return 'untitled-page';
    }

    const outcome = edit(adf);
    if (outcome !== 'changed') {
      return outcome;
    }

    const updateResponse = await fetchImpl(pageUrl, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: page.id,
        status: 'current',
        title: page.title,
        body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
        version: { number: page.version.number + 1, message },
      }),
    });
    if (updateResponse.ok) {
      return 'saved';
    }
    if (updateResponse.status === 403) {
      return 'no-page-access';
    }
    if (updateResponse.status !== 409) {
      const detail = await Promise.resolve(updateResponse.text?.()).catch(() => '');
      console.error({ status: updateResponse.status, detail: String(detail ?? '').slice(0, 1000) }, 'saving the page failed');
      return 'error';
    }
  }
  return 'error';
}
