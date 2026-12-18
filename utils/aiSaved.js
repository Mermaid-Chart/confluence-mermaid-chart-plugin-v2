/**
 * "Save for this page": a diagram generated from selected text waits here, per page and per
 * user, until the user types /mermaid on that page and picks it. Forge apps can't insert at
 * the selection, so the diagram is saved instead of written into the page.
 */

import { fetchLatestDiagram } from './diagramSync.js';
import { createMermaidChartDiagram, deleteMermaidChartDiagram } from './mermaidChartDiagrams.js';

/** A saved diagram is dropped if nobody inserts it within a week. */
export const savedTtlSeconds = 7 * 24 * 60 * 60;
const maxCodeChars = 50000;
const maxTitleChars = 120;
/** Thumbnails larger than this are not kept; the list then shows the Mermaid icon. */
const maxPreviewChars = 200000;

/** Redis key for one user's saved diagram on one page of one site. */
export function savedKey({ installation, pageId, accountId }) {
  return `ai-saved:${installation}:${pageId}:${accountId}`;
}

/** A draft diagram made by Mermaid AI in the dialog lives this long unless it is kept. */
export const draftTtlSeconds = 24 * 60 * 60;

/**
 * Redis key marking a Mermaid Chart diagram as a dialog draft of this user. Only marked
 * drafts are chatted on, overwritten or deleted by the dialog.
 */
export function draftKey({ installation, accountId, documentID }) {
  return `ai-draft:${installation}:${accountId}:${documentID}`;
}

export const isPageId = (value) => /^\d+$/.test(String(value ?? ''));

/**
 * The entry to store from a request body, or null when the body is unusable.
 * @returns {{ code: string, title: string, previewSvg: string, documentID?: string, savedAt: number } | null}
 */
export function savedEntryFromBody(body, now = Date.now) {
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (!code || code.length > maxCodeChars) {
    return null;
  }
  const title = typeof body.title === 'string' && body.title.trim()
    ? body.title.trim().slice(0, maxTitleChars)
    : 'Mermaid diagram';
  const previewSvg =
    typeof body.previewSvg === 'string' && body.previewSvg.length <= maxPreviewChars ? body.previewSvg : '';
  const entry = { code, title, previewSvg, savedAt: now() };
  if (typeof body.documentID === 'string' && /^[0-9a-f-]{36}$/i.test(body.documentID)) {
    entry.documentID = body.documentID;
  }
  return entry;
}

/**
 * Turns a saved diagram into macro config: reuses the Mermaid Chart diagram made by "Open in
 * editor" (with any edits made there since), or creates one from the saved code.
 * @returns {Promise<
 *   | { status: 'ready', diagram: { documentID, projectID, major, minor, title, code, mcUpdatedAt } }
 *   | { status: 'signed-out' | 'no-project' | 'limit-reached' | 'deleted' | 'no-access' | 'render-error' | 'error' }
 * >}
 */
export async function prepareSavedDiagram({ entry, baseURL, token, fetchImpl = fetch }) {
  let created = null;
  let ref;
  if (entry.documentID) {
    const response = await fetchImpl(`${baseURL}/rest-api/documents/${encodeURIComponent(entry.documentID)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (response.ok) {
      const document = await response.json();
      ref = {
        documentID: entry.documentID,
        projectID: document.projectID,
        major: document.major ?? 0,
        minor: document.minor ?? 1,
      };
    }
    // Deleted or unreachable in Mermaid Chart since: fall back to the saved code.
  }
  if (!ref) {
    created = await createMermaidChartDiagram({ baseURL, token, code: entry.code, title: entry.title, fetchImpl });
    if (created.status !== 'created') {
      return { status: created.status };
    }
    ref = created;
  }

  const latest = await fetchLatestDiagram({ baseURL, token, documentID: ref.documentID, fetchImpl });
  if (latest.status !== 'synced') {
    if (created) {
      await deleteMermaidChartDiagram({ baseURL, token, documentID: ref.documentID, fetchImpl });
    }
    return { status: latest.status === 'error' ? 'render-error' : latest.status };
  }
  return {
    status: 'ready',
    diagram: {
      documentID: ref.documentID,
      projectID: ref.projectID,
      major: ref.major,
      minor: ref.minor,
      title: entry.title,
      code: latest.code,
      mcUpdatedAt: latest.mcUpdatedAt,
    },
  };
}
