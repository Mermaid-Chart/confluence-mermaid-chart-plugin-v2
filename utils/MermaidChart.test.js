import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { MermaidChart } from './MermaidChart.js';

const makeApi = (store) =>
  new MermaidChart({ clientID: 'c', baseURL: 'https://mermaid.ai', redirectURI: 'https://x/callback', store });

afterEach(() => mock.restoreAll());

describe('MermaidChart', () => {
  it('lets Redis expire both sign-in records', async () => {
    const sets = [];
    const api = makeApi({
      get: async () => 'verifier',
      set: async (key, _val, _clientKey, options) => sets.push([key, options]),
    });
    mock.method(globalThis, 'fetch', async () => Response.json({ access_token: 'id.secret' }));

    await api.getAuthorizationData({ state: 's' });
    await api.handleAuthorizationResponse({ code: 'c', state: 's' });

    assert.deepEqual(sets, [
      ['state:s:code', { ex: 3600 }],
      ['state:s:token', { ex: 600 }],
    ]);
  });
});
