/**
 * Saves into the Confluence page that shows the diagram (a synced diagram, or its settings), using
 * the signed-in user's app token, so the page keeps it after a reload.
 */

import { applyDiagramToAdf, applySettingsToAdf } from '../shared/js/macroAdf.js';

// The macro config budget the editor keeps to (shared/js/imageUtils.js sizeConfig.maxRequestSize).
const maxDiagramBytes = 1048576;

/** The SVG as the editor stores it (base64, in diagramCode), or null when it is over the budget. */
export function encodeDiagram(svg, code) {
  const diagramCode = Buffer.from(svg, 'utf8').toString('base64');
  return diagramCode.length + code.length > maxDiagramBytes ? null : diagramCode;
}

/**
 * @returns {Promise<'saved' | 'unchanged' | 'not-on-page' | 'no-page-access' | 'too-large' | 'error'>}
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
  fetchImpl = fetch,
  now = Date.now,
}) {
  if (!validPageId(pageId)) {
    return 'error';
  }
  const diagramCode = encodeDiagram(svg, code);
  if (!diagramCode) {
    return 'too-large';
  }
  return updatePage({ apiBaseUrl, userToken, pageId, fetchImpl, message: 'Synced Mermaid Chart diagram' }, (adf) =>
    applyDiagramToAdf(adf, documentID, { diagramCode, mcSourceCode: code, updatedAt: String(now()), mcUpdatedAt }, { auto }),
  );
}

/**
 * Saves the diagram's settings (size, caption, auto-sync) into the macro they were opened from.
 * @returns {Promise<'saved' | 'unchanged' | 'not-on-page' | 'no-page-access' | 'error'>}
 */
export function saveSettingsToPage({ apiBaseUrl, userToken, pageId, localId, documentID, settings, fetchImpl = fetch }) {
  return updatePage({ apiBaseUrl, userToken, pageId, fetchImpl, message: 'Changed Mermaid diagram settings' }, (adf) =>
    applySettingsToAdf(adf, { localId, documentID }, settings),
  );
}

const validPageId = (pageId) => /^\d+$/.test(String(pageId ?? ''));

/**
 * Reads the page, lets `apply` change its ADF and saves it as the next version.
 * @param {(adf: object) => { matched: number, changed: number }} apply
 */
async function updatePage({ apiBaseUrl, userToken, pageId, fetchImpl, message }, apply) {
  if (!validPageId(pageId)) {
    return 'error';
  }
  const pageUrl = `${apiBaseUrl}/wiki/api/v2/pages/${pageId}`;
  const headers = { Accept: 'application/json', Authorization: `Bearer ${userToken}` };

  // More tries cover someone publishing the page between our read and write, and the other diagrams
  // on the page syncing on load at the same time.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const pageResponse = await fetchImpl(`${pageUrl}?body-format=atlas_doc_format`, { headers });
    if (pageResponse.status === 403 || pageResponse.status === 404) {
      return 'no-page-access';
    }
    if (!pageResponse.ok) {
      console.error({ status: pageResponse.status }, 'page save: reading the page failed');
      return 'error';
    }
    const page = await pageResponse.json();
    const adf = JSON.parse(page.body?.atlas_doc_format?.value || 'null');
    if (!adf || typeof page.version?.number !== 'number') {
      return 'error';
    }

    const { matched, changed } = apply(adf);
    if (!matched) {
      return 'not-on-page';
    }
    if (!changed) {
      return 'unchanged';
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
      console.error({ status: updateResponse.status }, 'page save: saving the page failed');
      return 'error';
    }
  }
  return 'error';
}
