import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { encryptStoredToken, fetchForgeUserToken, saveForgeUserToken } from './forgeUserProps.js';

const user = { apiBaseUrl: 'https://api', accountId: 'acc-1', userToken: 'ut' };
let stored;

beforeEach(() => {
  stored = '';
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (_url, { method, body }) => {
    if (method === 'GET') {
      return Response.json({ value: { token: stored } });
    }
    stored = JSON.parse(body).value.token;
    return new Response(null, { status: 200 });
  });
});

afterEach(() => {
  delete process.env.TOKEN_ENCRYPTION_KEY;
  mock.restoreAll();
});

describe('stored Mermaid Chart token', () => {
  it('stays plain text without a key', async () => {
    await saveForgeUserToken({ ...user, token: 'id.secret' });
    assert.equal(stored, 'id.secret');
    assert.equal(await fetchForgeUserToken(user), 'id.secret');
  });

  it('is encrypted with a key, and cleared on sign out', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = 'k';
    await saveForgeUserToken({ ...user, token: 'id.secret' });
    assert.match(stored, /^enc:v1:/);
    assert.equal(await fetchForgeUserToken(user), 'id.secret');

    await saveForgeUserToken({ ...user, token: '' });
    assert.equal(stored, '');
    assert.equal(await fetchForgeUserToken(user), '');
  });

  it('reading never writes, so it cannot undo a sign-out', async () => {
    stored = 'id.secret';
    process.env.TOKEN_ENCRYPTION_KEY = 'k';
    assert.equal(await fetchForgeUserToken(user), 'id.secret');
    assert.equal(stored, 'id.secret');
  });

  it('encryptStoredToken encrypts plain text once and leaves a signed-out user alone', async () => {
    stored = 'id.secret';
    await encryptStoredToken(user);
    assert.equal(stored, 'id.secret');

    process.env.TOKEN_ENCRYPTION_KEY = 'k';
    await encryptStoredToken(user);
    const encrypted = stored;
    assert.match(encrypted, /^enc:v1:/);
    await encryptStoredToken(user);
    assert.equal(stored, encrypted);
    assert.equal(await fetchForgeUserToken(user), 'id.secret');

    stored = '';
    await encryptStoredToken(user);
    assert.equal(stored, '');
  });

  it('reads as signed out with another key, no key, or for another user', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = 'k';
    await saveForgeUserToken({ ...user, token: 'id.secret' });
    assert.equal(await fetchForgeUserToken({ ...user, accountId: 'acc-2' }), '');
    process.env.TOKEN_ENCRYPTION_KEY = 'other';
    assert.equal(await fetchForgeUserToken(user), '');
    delete process.env.TOKEN_ENCRYPTION_KEY;
    assert.equal(await fetchForgeUserToken(user), '');
  });
});
