/**
 * Puts a new Mermaid Chart macro into a published page's ADF, just below the text the user
 * selected when they made the diagram with AI ("Create Mermaid diagram" on selected text).
 */

import { randomUUID } from 'node:crypto';
import { maxDiagramBytes } from './confluencePage.js';

/** The "Create Mermaid diagram" macro (manifest.yml): Edit on the inserted diagram opens it. */
export const insertedMacroModuleKey = 'mermaid';
const insertedMacroTitle = 'Create Mermaid diagram';
// The selection's first or last characters, when the whole selection spans several blocks.
// Shorter pieces are tried down to minEdgeChars, so a piece that crosses a block edge still matches.
const edgeChars = 40;
const minEdgeChars = 12;

/** The last path segment of an ARI or id ("ari:cloud:ecosystem::app/<id>" → "<id>"). */
const lastSegment = (value) => String(value ?? '').split('/').pop();

/**
 * The ADF node Confluence stores for a Forge macro of this app with `config` as its config.
 * @param {{ appId: string, environmentId: string, environmentType?: string, config: object,
 *   moduleKey?: string, title?: string, localId?: string }} options
 *   `appId` and `environmentId` as the Forge invocation token gives them (ARIs or bare ids).
 */
export function forgeMacroNode({
  appId,
  environmentId,
  environmentType = 'PRODUCTION',
  config,
  moduleKey = insertedMacroModuleKey,
  title = insertedMacroTitle,
  localId = randomUUID(),
}) {
  const app = lastSegment(appId);
  const environment = lastSegment(environmentId);
  if (!app || !environment) {
    throw new Error('Missing app or environment id for the macro');
  }
  const extensionKey = `${app}/${environment}/static/${moduleKey}`;
  return {
    type: 'extension',
    attrs: {
      layout: 'default',
      extensionType: 'com.atlassian.ecosystem',
      extensionKey,
      text: title,
      parameters: {
        layout: 'extension',
        guestParams: config,
        localId,
        extensionId: `ari:cloud:ecosystem::extension/${extensionKey}`,
        extensionTitle: title,
        forgeEnvironment: String(environmentType || 'PRODUCTION').toUpperCase(),
      },
      localId,
    },
  };
}

/**
 * The macro config for an AI diagram put into the page (design 20: Large, captioned with its title).
 * The dialog draws `svg` from `drawnCode` as Sync draws it (the server renders nothing), and the page
 * keeps that code with the picture. Mermaid Chart's last-saved time is kept only when it has the same
 * code, so otherwise auto-sync on load brings the page up to date.
 * @param {{ diagram: { documentID, projectID, major, minor, title, code, mcUpdatedAt? }, svg: string,
 *   drawnCode: string, ownerAccountId?: string, now?: () => number }} options
 * @returns {object | null} null when the diagram is over the macro budget
 */
export function aiDiagramConfig({ diagram, svg, drawnCode, ownerAccountId, now = Date.now }) {
  // Buffer, not the browser's btoa helper: a lone surrogate in a label would make that throw.
  const diagramCode = Buffer.from(svg, 'utf8').toString('base64');
  if (diagramCode.length + drawnCode.length > maxDiagramBytes) {
    return null;
  }
  return {
    documentID: diagram.documentID,
    projectID: diagram.projectID,
    major: diagram.major,
    minor: diagram.minor,
    caption: diagram.title || '',
    diagramCode,
    mcSourceCode: drawnCode,
    ...(diagram.mcUpdatedAt && diagram.code === drawnCode && { mcUpdatedAt: diagram.mcUpdatedAt }),
    mcDiagramType: drawnCode.trim().split(/\s/)[0] || 'unknown',
    size: 'Large',
    // The diagram follows its owner's global auto-sync, as one added with the editor does.
    ...(ownerAccountId && { ownerAccountId }),
    updatedAt: String(now()),
  };
}

/** True for what the dialog drew for the page: SVG markup, not an image or anything else. */
export const isSvgMarkup = (value) => typeof value === 'string' && /^\s*<svg[\s>]/i.test(value);

/**
 * True when the selection was made in an editor rather than on a published page: a live doc
 * (always open for editing), or an editor URL (edit-v2, resumedraft, createpage).
 * @param {{ contentSubtype?: string, location?: string }} body
 */
export function isBeingEdited(body) {
  if (String(body?.contentSubtype ?? '').toLowerCase() === 'live') {
    return true;
  }
  return /\/pages\/edit(-v2)?\/|resumedraft\.action|createpage\.action|[?&]mode=edit\b/i.test(String(body?.location ?? ''));
}

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The plain text of an ADF node, with line breaks and block edges as spaces. */
function textOf(node) {
  if (!node || typeof node !== 'object') {
    return '';
  }
  if (node.type === 'text') {
    return node.text || '';
  }
  if (node.type === 'hardBreak') {
    return ' ';
  }
  return (Array.isArray(node.content) ? node.content : []).map(textOf).join(' ');
}

/**
 * Where the diagram goes in the page's top-level blocks: after the block holding the selected
 * text (its end, when the selection spans several blocks), or at the end of the page when the
 * text can't be found. The first match wins when the same text appears twice.
 * @returns {{ index: number, found: boolean }} `index` is where to insert in `adf.content`
 */
export function insertIndexAfterText(adf, selectedText) {
  const blocks = Array.isArray(adf?.content) ? adf.content : [];
  const atEnd = { index: blocks.length, found: false };
  const wanted = squash(selectedText);
  if (!wanted) {
    return atEnd;
  }
  const texts = blocks.map((block) => squash(textOf(block)));
  const find = (needle, from = 0) =>
    texts.findIndex((text, i) => i >= from && needle && text.includes(needle));
  /** The first block (from `from`) holding the longest head or tail of the selection that fits in one. */
  const findEdge = (edge, from = 0) => {
    for (let n = Math.min(edgeChars, wanted.length); n >= minEdgeChars; n -= 1) {
      const at = find((edge === 'start' ? wanted.slice(0, n) : wanted.slice(-n)).trim(), from);
      if (at >= 0) {
        return at;
      }
    }
    return -1;
  };

  let at = find(wanted);
  if (at < 0) {
    // Spans several blocks: after the one with its end, else after the one with its start.
    const start = findEdge('start');
    const end = findEdge('end', Math.max(start, 0));
    at = end >= 0 ? end : start;
  }
  return at < 0 ? atEnd : { index: at + 1, found: true };
}

/** Inserts `node` into `adf` below the selected text (see insertIndexAfterText). */
export function insertNodeAfterText(adf, node, selectedText) {
  if (!Array.isArray(adf.content)) {
    adf.content = [];
  }
  const { index, found } = insertIndexAfterText(adf, selectedText);
  adf.content.splice(index, 0, node);
  return { index, found };
}
