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

  it('deletes the token by its id, as a same-origin form post', async () => {
    const fetchMock = mock.method(globalThis, 'fetch', async () => Response.json({ tokens: [] }));

    await makeApi().revokeToken('token-id.secret');

    const [url, options] = fetchMock.mock.calls[0].arguments;
    assert.equal(url, 'https://mermaid.ai/app/user/settings/_data');
    assert.equal(options.headers.Authorization, 'Bearer token-id.secret');
    assert.equal(options.headers.Origin, 'https://mermaid.ai');
    assert.equal(options.body.toString(), 'intent=deleteToken&tokenID=token-id');
  });

  it('does not take the redirect to the login page for success', async () => {
    mock.method(globalThis, 'fetch', async () => new Response(null, { status: 302 }));
    await assert.rejects(makeApi().revokeToken('token-id.secret'), /302/);
  });
});
