import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchLatestDiagram } from './diagramSync.js';

const documentID = '5f0b6f8e-1c2d-4e3f-9a8b-7c6d5e4f3a2b';
const baseURL = 'https://mermaid.ai';

/** A fetch that answers the document and the user requests from a small table. */
function fakeFetch({ document, user = { status: 200, body: { mermaidTheme: 'forest' } } }) {
  const calls = [];
  const respond = ({ status, body }) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return respond(url.endsWith('/rest-api/users/me') ? user : document);
  };
  return { fetchImpl, calls };
}

const sync = (fetchImpl) =>
  fetchLatestDiagram({ baseURL, token: 'mc-token', documentID, fetchImpl });

const positions = { nodes: { A: { x: 10, y: 20 } }, edges: {} };

describe('fetchLatestDiagram', () => {
  it('returns what the plugin needs to draw the diagram itself, without fetching an SVG', async () => {
    const { fetchImpl, calls } = fakeFetch({
      document: {
        status: 200,
        body: { code: 'flowchart LR\n  A --> B', updatedAt: '2026-12-11T10:00:00.000Z', positions },
      },
    });

    assert.deepEqual(await sync(fetchImpl), {
      status: 'synced',
      code: 'flowchart LR\n  A --> B',
      mcUpdatedAt: '2026-12-11T10:00:00.000Z',
      positions,
      theme: 'forest',
    });
    assert.deepEqual(
      calls.map(({ url }) => url),
      [`${baseURL}/rest-api/documents/${documentID}`, `${baseURL}/rest-api/users/me`],
    );
    assert.ok(calls.every(({ options }) => options.headers.Authorization === 'Bearer mc-token'));
  });

  it("draws with the diagram type's default theme when the user's theme can't be read", async () => {
    const failed = fakeFetch({
      document: { status: 200, body: { code: 'flowchart LR' } },
      user: { status: 500, body: {} },
    });
    assert.equal((await sync(failed.fetchImpl)).theme, '');

    const odd = fakeFetch({
      document: { status: 200, body: { code: 'flowchart LR' } },
      user: { status: 200, body: { mermaidTheme: 'x" onload="alert(1)' } },
    });
    assert.equal((await sync(odd.fetchImpl)).theme, '');
  });

  it('skips the diagram when Mermaid Chart has not saved it since the page did', async () => {
    const { fetchImpl, calls } = fakeFetch({
      document: { status: 200, body: { code: 'flowchart LR', updatedAt: '2026-12-11T10:00:00.000Z' } },
    });
    const result = await fetchLatestDiagram({
      baseURL,
      token: 'mc-token',
      documentID,
      since: '2026-12-11T10:00:00.000Z',
      fetchImpl,
    });
    assert.deepEqual(result, { status: 'unchanged' });
    assert.equal(calls.length, 1);
  });

  it('fetches the diagram when Mermaid Chart saved it after the page did', async () => {
    const { fetchImpl } = fakeFetch({
      document: { status: 200, body: { code: 'flowchart LR', updatedAt: '2026-12-11T11:00:00.000Z' } },
    });
    const result = await fetchLatestDiagram({
      baseURL,
      token: 'mc-token',
      documentID,
      since: '2026-12-11T10:00:00.000Z',
      fetchImpl,
    });
    assert.equal(result.status, 'synced');
    assert.equal(result.mcUpdatedAt, '2026-12-11T11:00:00.000Z');
  });

  it('reports a deleted diagram', async () => {
    const { fetchImpl } = fakeFetch({
      document: {
        status: 404,
        body: { message: 'Sorry, this diagram has been deleted and is no longer accessible.' },
      },
    });
    assert.deepEqual(await sync(fetchImpl), { status: 'deleted' });
  });

  it('reports a diagram the account cannot open', async () => {
    const { fetchImpl } = fakeFetch({
      document: { status: 404, body: { message: 'Sorry, you do not have access to this diagram.' } },
    });
    assert.deepEqual(await sync(fetchImpl), { status: 'no-access' });
  });

  it('treats a 404 without a known reason as unavailable', async () => {
    // Older Mermaid Chart deployments answered "Document Not found" for both cases.
    const { fetchImpl } = fakeFetch({
      document: { status: 404, body: { message: 'Document Not found' } },
    });
    assert.deepEqual(await sync(fetchImpl), { status: 'unavailable' });
  });

  it('asks the user to sign in again when the token is rejected', async () => {
    const { fetchImpl } = fakeFetch({ document: { status: 401, body: { message: 'Unauthorized' } } });
    assert.deepEqual(await sync(fetchImpl), { status: 'signed-out' });
  });

  it('fails when the diagram has no code', async () => {
    const empty = fakeFetch({ document: { status: 200, body: { code: '  ' } } });
    assert.deepEqual(await sync(empty.fetchImpl), { status: 'error' });
  });

  it('rejects an ID that is not a UUID without calling Mermaid Chart', async () => {
    const { fetchImpl, calls } = fakeFetch({ document: { status: 200, body: { code: 'x' } } });
    const result = await fetchLatestDiagram({
      baseURL,
      token: 'mc-token',
      documentID: '../users/me',
      fetchImpl,
    });
    assert.deepEqual(result, { status: 'error' });
    assert.equal(calls.length, 0);
  });
});
