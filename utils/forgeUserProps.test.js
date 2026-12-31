import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { fetchForgeUserToken, moveTokenToSecretStorage, saveForgeUserToken } from './forgeUserProps.js';

const oldSite = { apiBaseUrl: 'https://api', accountId: '712020:acc-1', userToken: 'ut' };
const site = { ...oldSite, systemToken: 'st', storageApiBaseUrl: 'https://storage' };
const KEY = 'mermaid-token:712020:acc-1';
let property;
let secrets;
let failing;

beforeEach(() => {
  property = '';
  secrets = new Map();
  failing = '';
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (url, { method, headers, body }) => {
    if (failing && `${method} ${url}`.includes(failing)) {
      return Response.json({ code: 'INTERNAL' }, { status: 500 });
    }
    const data = body && JSON.parse(body);
    if (url.startsWith('https://storage/kvs/v1/secret/')) {
      assert.equal(headers.Authorization, 'Bearer st');
      const operation = url.split('/').pop();
      if (operation === 'set') {
        secrets.set(data.key, data.value);
        return new Response(null, { status: 204 });
      }
      if (!secrets.has(data.key)) {
        return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
      }
      if (operation === 'delete') {
        secrets.delete(data.key);
        return new Response(null, { status: 204 });
      }
      return Response.json({ key: data.key, value: secrets.get(data.key) });
    }
    assert.equal(headers.Authorization, 'Bearer ut');
    if (method === 'GET') {
      return Response.json({ value: { token: property } });
    }
    property = data.value.token;
    return new Response(null, { status: 200 });
  });
});

afterEach(() => mock.restoreAll());

describe('stored Mermaid Chart token', () => {
  it('stays in the user property on a site without the storage permission', async () => {
    await saveForgeUserToken({ ...oldSite, token: 'id.secret' });
    await moveTokenToSecretStorage(oldSite);
    assert.equal(property, 'id.secret');
    assert.equal(secrets.size, 0);
    assert.equal(await fetchForgeUserToken(oldSite), 'id.secret');

    await saveForgeUserToken({ ...oldSite, token: '' });
    assert.equal(await fetchForgeUserToken(oldSite), '');
  });

  it('is kept only in secret storage, per user, and deleted on sign out', async () => {
    await saveForgeUserToken({ ...site, token: 'id.secret' });
    assert.deepEqual([...secrets], [[KEY, 'id.secret']]);
    assert.equal(property, '');
    assert.equal(await fetchForgeUserToken(site), 'id.secret');
    assert.equal(await fetchForgeUserToken({ ...site, accountId: 'other' }), '');

    await saveForgeUserToken({ ...site, token: '' });
    assert.equal(secrets.size, 0);
    assert.equal(await fetchForgeUserToken(site), '');
  });

  it('is still read from the property until it is moved', async () => {
    property = 'id.secret';
    assert.equal(await fetchForgeUserToken(site), 'id.secret');
    await moveTokenToSecretStorage(site);
    assert.equal(property, '');
    assert.equal(await fetchForgeUserToken(site), 'id.secret');
  });

  it('a new sign-in replaces an old token left in the property', async () => {
    property = 'old.secret';
    await saveForgeUserToken({ ...site, token: 'new.secret' });
    assert.equal(property, '');
    assert.equal(await fetchForgeUserToken(site), 'new.secret');
  });

  it('signing out also clears a token that was never moved', async () => {
    property = 'id.secret';
    await saveForgeUserToken({ ...site, token: '' });
    assert.equal(await fetchForgeUserToken(site), '');
  });

  it('keeps the property when moving fails, and signs nobody out', async () => {
    property = 'id.secret';
    failing = 'secret/set';
    await moveTokenToSecretStorage(site);
    assert.equal(property, 'id.secret');
    assert.equal(await fetchForgeUserToken(site), 'id.secret');
  });

  it('a failed save is an error, never a plain-text copy', async () => {
    failing = 'secret/set';
    await assert.rejects(saveForgeUserToken({ ...site, token: 'id.secret' }), /500/);
    assert.equal(property, '');
  });
});
