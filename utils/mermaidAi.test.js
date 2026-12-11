import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateWithMermaidAi, repairWithMermaidAi } from './mermaidAi.js';

const baseURL = 'https://mc.example.test';
const documentID = '5f0b6f8e-1c2d-4e3f-9a8b-7c6d5e4f3a2b';
const json = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

function fakeMermaidChart(answers) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    const path = url.replace(baseURL, '').split('?')[0];
    calls.push({ method, path, body: options.body && JSON.parse(options.body) });
    return answers[`${method} ${path}`] ?? json(500, {});
  };
  return { calls, fetchImpl };
}

const chatReply = (text, thread = 'thread-1') => json(200, { text, documentChatThreadID: thread });
const draftAnswers = {
  'GET /rest-api/projects': json(200, [{ id: 'p1' }]),
  'POST /rest-api/projects/p1/documents': json(200, { documentID, projectID: 'p1', major: 0, minor: 1 }),
};

describe('generateWithMermaidAi', () => {
  it('creates a draft, asks Mermaid AI and returns the diagram and thread', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({
      ...draftAnswers,
      'POST /rest-api/openai/chat': chatReply('Here it is:\n```mermaid\n%% title: Release flow\nflowchart LR\n  A --> B\n```'),
    });
    const result = await generateWithMermaidAi({ baseURL, token: 't', text: 'Release goes A then B', prompt: '', fetchImpl });
    assert.deepEqual(result, {
      status: 'ok',
      code: 'flowchart LR\n  A --> B',
      title: 'Release flow',
      documentID,
      threadID: 'thread-1',
      created: true,
    });
    const chat = calls.find((c) => c.path === '/rest-api/openai/chat').body;
    assert.equal(chat.documentID, documentID);
    assert.equal(chat.code, '');
    assert.equal(chat.autoFetchHistory, true);
    assert.equal(chat.messages[0].role, 'user');
    assert.match(chat.messages[0].content, /<text>\nRelease goes A then B\n<\/text>/);
  });

  it('continues the thread on the same draft when updating', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({
      'POST /rest-api/openai/chat': chatReply('```mermaid\nflowchart LR\n  A --> B --> C\n```', 'thread-1'),
    });
    const result = await generateWithMermaidAi({
      baseURL, token: 't', text: 'x', prompt: 'add C', current: 'flowchart LR\n  A --> B', documentID, threadID: 'thread-1', fetchImpl,
    });
    assert.equal(result.status, 'ok');
    assert.equal(result.created, false);
    assert.equal(calls.length, 1);
    const chat = calls[0].body;
    assert.equal(chat.documentChatThreadID, 'thread-1');
    assert.equal(chat.code, 'flowchart LR\n  A --> B');
    assert.match(chat.messages[0].content, /^Update the current diagram: add C/);
  });

  it('reports used-up AI credits (402) and keeps the draft id', async () => {
    const { fetchImpl } = fakeMermaidChart({ ...draftAnswers, 'POST /rest-api/openai/chat': json(402, 'limit') });
    const result = await generateWithMermaidAi({ baseURL, token: 't', text: 'x', fetchImpl });
    assert.deepEqual(result, { status: 'ai-credits', documentID, created: true });
  });

  it('reports a reply without a diagram', async () => {
    const { fetchImpl } = fakeMermaidChart({ ...draftAnswers, 'POST /rest-api/openai/chat': chatReply('I need more detail.') });
    const result = await generateWithMermaidAi({ baseURL, token: 't', text: 'x', fetchImpl });
    assert.equal(result.status, 'no-diagram');
  });

  it('reports a signed-out token before creating anything', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({ 'GET /rest-api/projects': json(401, {}) });
    assert.deepEqual(await generateWithMermaidAi({ baseURL, token: 't', text: 'x', fetchImpl }), { status: 'signed-out' });
    assert.equal(calls.length, 1);
  });
});

describe('repairWithMermaidAi', () => {
  it('returns the repaired code', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({
      'POST /rest-api/openai/repair': json(200, { result: 'ok', code: '```mermaid\nflowchart TD\n  A --> B\n```', solved: true }),
    });
    const result = await repairWithMermaidAi({ baseURL, token: 't', code: 'flowchart TD\n A -->', error: 'Parse error', documentID, fetchImpl });
    assert.deepEqual(result, { status: 'ok', code: 'flowchart TD\n  A --> B', title: '' });
    assert.deepEqual(calls[0].body, { code: 'flowchart TD\n A -->', error: 'Parse error', diagramDocumentID: documentID });
  });

  it('reports an unsolved repair', async () => {
    const { fetchImpl } = fakeMermaidChart({ 'POST /rest-api/openai/repair': json(200, { result: 'fail', code: 'no' }) });
    assert.deepEqual(await repairWithMermaidAi({ baseURL, token: 't', code: 'x', error: 'e', fetchImpl }), { status: 'unsolved' });
  });
});
