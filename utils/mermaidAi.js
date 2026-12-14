/**
 * Mermaid AI for "Create Mermaid diagram" on selected page text. The calls match the Mermaid
 * Chart SDK's diagramChat() and repairDiagram() (Mermaid-Chart/plugins, packages/sdk).
 *
 * Mermaid AI's chat works on a diagram, so the first request creates an empty draft diagram
 * in the user's account; follow-up prompts continue the same chat thread on that draft.
 */

import { randomUUID } from 'node:crypto';
import { buildChatMessage, parseDiagramReply } from './aiPrompt.js';
import { createEmptyMermaidChartDiagram } from './mermaidChartDiagrams.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isDocumentID = (value) => uuidPattern.test(String(value ?? ''));

/** Status for a failed Mermaid AI call. 402 means the user's AI credits are used up. */
async function aiFailure(step, response) {
  const detail = await Promise.resolve(response.text?.()).catch(() => '');
  console.error({ step, status: response.status, detail: String(detail ?? '').slice(0, 500) }, 'Mermaid AI call failed');
  if (response.status === 401) {
    return { status: 'signed-out' };
  }
  if (response.status === 402) {
    return { status: 'ai-credits' };
  }
  return { status: 'error' };
}

const headersFor = (token) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/json',
  'Content-Type': 'application/json',
});

/**
 * Asks Mermaid AI for a diagram of `text`, or to change `current` as `prompt` says.
 * `documentID` and `threadID` come from an earlier call; without them a draft is created.
 * @returns {Promise<
 *   | { status: 'ok', code: string, title: string, documentID: string, threadID: string, created: boolean }
 *   | { status: 'no-diagram', documentID: string, threadID: string, created: boolean }
 *   | { status: 'signed-out' | 'ai-credits' | 'no-project' | 'limit-reached' | 'error', documentID?: string, created?: boolean }
 * >}
 *   `created` says this call made the draft, so the caller can remember it.
 */
export async function generateWithMermaidAi({
  baseURL,
  token,
  text,
  prompt,
  current = '',
  documentID,
  threadID,
  fetchImpl = fetch,
}) {
  let draftID = isDocumentID(documentID) ? documentID : '';
  let created = false;
  if (!draftID) {
    const draft = await createEmptyMermaidChartDiagram({ baseURL, token, fetchImpl });
    if (draft.status !== 'created') {
      return { status: draft.status };
    }
    draftID = draft.documentID;
    created = true;
  }

  const updating = Boolean(current && current.trim());
  const response = await fetchImpl(`${baseURL}/rest-api/openai/chat`, {
    method: 'POST',
    headers: headersFor(token),
    body: JSON.stringify({
      messages: [
        {
          id: randomUUID(),
          role: 'user',
          content: buildChatMessage({ text, prompt, updating }),
          experimental_attachments: [],
        },
      ],
      code: updating ? current : '',
      documentID: draftID,
      documentChatThreadID: typeof threadID === 'string' && threadID ? threadID : undefined,
      parentID: null,
      autoFetchHistory: true,
    }),
  });
  if (!response.ok) {
    return { ...(await aiFailure('chat', response)), documentID: draftID, created };
  }
  const data = await response.json().catch(() => ({}));
  const nextThreadID = typeof data?.documentChatThreadID === 'string' ? data.documentChatThreadID : threadID || '';
  const { code, title } = parseDiagramReply(data?.text);
  if (!code) {
    console.error({ reply: String(data?.text ?? '').slice(0, 300) }, 'Mermaid AI replied without a diagram');
    return { status: 'no-diagram', documentID: draftID, threadID: nextThreadID, created };
  }
  return { status: 'ok', code, title, documentID: draftID, threadID: nextThreadID, created };
}

/**
 * Asks Mermaid AI to fix code that Mermaid could not parse.
 * @returns {Promise<{ status: 'ok', code: string, title: string } | { status: 'unsolved' | 'signed-out' | 'ai-credits' | 'error' }>}
 */
export async function repairWithMermaidAi({ baseURL, token, code, error, documentID, fetchImpl = fetch }) {
  const response = await fetchImpl(`${baseURL}/rest-api/openai/repair`, {
    method: 'POST',
    headers: headersFor(token),
    body: JSON.stringify({
      code,
      error: String(error ?? '').slice(0, 2000),
      ...(isDocumentID(documentID) ? { diagramDocumentID: documentID } : {}),
    }),
  });
  if (!response.ok) {
    return aiFailure('repair', response);
  }
  const data = await response.json().catch(() => ({}));
  const repaired = data?.result === 'ok' ? parseDiagramReply(data.code) : { code: '' };
  return repaired.code ? { status: 'ok', code: repaired.code, title: repaired.title } : { status: 'unsolved' };
}
