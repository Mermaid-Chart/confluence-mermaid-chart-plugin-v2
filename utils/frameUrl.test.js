import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildFrameUrl, insertMacroKey, pickerPath } from './frameUrl.js';

describe('pickerPath', () => {
  it('opens search alone, without the picker, for the Insert Mermaid diagram command', () => {
    assert.equal(pickerPath(insertMacroKey), '/app/plugins/confluence/search?pluginSource=confluence');
  });

  it('opens the plain picker for the Create Mermaid diagram command', () => {
    assert.equal(pickerPath('mermaid'), '/app/plugins/confluence/select?pluginSource=confluence');
    assert.equal(pickerPath(undefined), '/app/plugins/confluence/select?pluginSource=confluence');
  });
});

describe('buildFrameUrl', () => {
  it('encodes the redirect so its own query parameters survive the sign-in frame', () => {
    const path = '/app/plugins/confluence/select?pluginSource=confluence&project-id=p1';
    const url = new URL(buildFrameUrl('https://mermaid.ai', 'tok', path));
    assert.equal(url.pathname, '/oauth/frame/');
    assert.equal(url.searchParams.get('token'), 'tok');
    assert.equal(url.searchParams.get('redirect'), path);
    assert.equal(url.searchParams.has('project-id'), false);
  });
});
