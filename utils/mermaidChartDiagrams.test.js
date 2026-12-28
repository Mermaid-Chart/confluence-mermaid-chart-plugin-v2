import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { markInsertedInConfluence } from './mermaidChartDiagrams.js';

const baseURL = 'https://mc.example.test';
const documentID = '5f0b6f8e-1c2d-4e3f-9a8b-7c6d5e4f3a2b';

describe('markInsertedInConfluence', () => {
  it('tells Mermaid Chart the diagram is on a Confluence page, as the user', async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 204 };
    };
    await markInsertedInConfluence({ baseURL, token: 't', documentID, fetchImpl });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${baseURL}/rest-api/documents/${documentID}/confluence`);
    assert.equal(calls[0].options.method, 'PUT');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer t');
  });

  it('never throws, so an insert never fails because of the badge', async () => {
    const offline = async () => {
      throw new Error('offline');
    };
    await markInsertedInConfluence({ baseURL, token: 't', documentID, fetchImpl: offline });
    const refused = async () => ({ ok: false, status: 500 });
    await markInsertedInConfluence({ baseURL, token: 't', documentID, fetchImpl: refused });
  });
});
