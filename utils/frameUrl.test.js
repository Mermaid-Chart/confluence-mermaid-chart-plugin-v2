import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildFrameUrl, editorPath, insertMacroKey, pickerPath, recentMacroKey } from './frameUrl.js';

describe('pickerPath', () => {
  it('opens search alone, without the picker, for the Insert Mermaid diagram command', () => {
    assert.equal(pickerPath(insertMacroKey), '/app/plugins/confluence/search?pluginSource=confluence');
  });

  it('opens the plain picker for the Create Mermaid diagram command', () => {
    assert.equal(pickerPath('mermaid'), '/app/plugins/confluence/select?pluginSource=confluence');
    assert.equal(pickerPath(undefined), '/app/plugins/confluence/select?pluginSource=confluence');
  });

  it('opens the Create picker for Recent Mermaid diagram when there is no recent diagram', () => {
    assert.equal(pickerPath(recentMacroKey), '/app/plugins/confluence/select?pluginSource=confluence');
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

describe('editorPath', () => {
  it('opens the version saved in the macro', () => {
    assert.equal(
      editorPath({ projectID: 'p1', documentID: 'd1', major: 2, minor: 5 }),
      '/app/projects/p1/diagrams/d1/version/v2.5/edit?pluginSource=confluence',
    );
  });

  it('opens the latest version of a diagram picked from search, which names no version', () => {
    assert.equal(
      editorPath({ projectID: 'p1', documentID: 'd1' }),
      '/app/projects/p1/diagrams/d1/edit?pluginSource=confluence',
    );
  });
});
