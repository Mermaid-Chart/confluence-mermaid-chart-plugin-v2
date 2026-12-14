import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getContextJWT, getLoginData } from '../public/js/editor/loginData.js';
import { createLoginDataHandler } from '../routes/loginData.js';

test('getLoginData keeps the sign-in link the editor page came with', async () => {
  let fetched = false;
  const data = await getLoginData({ loginURL: 'https://mc/oauth/authorize?x', loginState: 's1' }, async () => {
    fetched = true;
    return {};
  });
  assert.deepEqual(data, { loginURL: 'https://mc/oauth/authorize?x', loginState: 's1' });
  assert.equal(fetched, false);
});

// The page only has a link when no one was signed in at load. After "Reset Access Token"
// on Mermaid Chart's error page the Login screen shows with none, so Sign in opened a blank window.
test('getLoginData fetches a new sign-in link when the page has none', async () => {
  const data = await getLoginData({ loginURL: '', loginState: '' }, async () => ({
    url: 'https://mc/oauth/authorize?y',
    state: 's2',
  }));
  assert.deepEqual(data, { loginURL: 'https://mc/oauth/authorize?y', loginState: 's2' });
});

test('getLoginData fails when no sign-in link comes back', async () => {
  await assert.rejects(getLoginData({}, async () => ({})));
});

// The page's JWT lasts 15 minutes; an expired sign-in shows up later than that.
test('getContextJWT asks Confluence for a current token', async () => {
  const AP = { context: { getToken: (callback) => callback('fresh') } };
  assert.equal(await getContextJWT(AP, 'page'), 'fresh');
});

test('getContextJWT uses the page token outside Confluence', async () => {
  assert.equal(await getContextJWT(undefined, 'page'), 'page');
  const AP = { context: { getToken: (callback) => callback('') } };
  assert.equal(await getContextJWT(AP, 'page'), 'page');
});

test('GET /login_data answers with a new sign-in link', async () => {
  const mermaidAPI = {
    getAuthorizationData: async ({ trackingParams }) => {
      assert.equal(trackingParams.utm_source, 'mermaid_chart_confluence_plugin');
      return { url: 'https://mc/oauth/authorize?z', state: 's3', scope: 'email' };
    },
  };
  let body;
  const res = { json: (value) => (body = value), status: () => res };
  await createLoginDataHandler(mermaidAPI)({}, res);
  assert.deepEqual(body, { url: 'https://mc/oauth/authorize?z', state: 's3' });
});

test('GET /login_data answers 503 when no link can be made', async () => {
  const mermaidAPI = {
    getAuthorizationData: async () => {
      throw new Error('store down');
    },
  };
  let code;
  let body;
  const res = {
    status: (value) => {
      code = value;
      return res;
    },
    json: (value) => (body = value),
  };
  await createLoginDataHandler(mermaidAPI)({}, res);
  assert.equal(code, 503);
  assert.ok(body.error);
});
