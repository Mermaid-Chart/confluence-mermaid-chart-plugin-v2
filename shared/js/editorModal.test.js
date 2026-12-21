import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { editorModalConfig, openEditorConfig } from './editorModal.js';

describe('openEditorConfig', () => {
  it('takes the diagram the search page asked to open', () => {
    assert.deepEqual(openEditorConfig({ documentID: 'd1', projectID: 'p1' }), {
      documentID: 'd1',
      projectID: 'p1',
    });
  });

  it('keeps nothing else the message carries', () => {
    assert.deepEqual(openEditorConfig({ documentID: 'd1', projectID: 'p1', diagramCode: 'x' }), {
      documentID: 'd1',
      projectID: 'p1',
    });
  });

  for (const [name, data] of [
    ['no data', undefined],
    ['a missing project', { documentID: 'd1' }],
    ['an empty diagram id', { documentID: '', projectID: 'p1' }],
    ['ids that are not text', { documentID: 1, projectID: { id: 'p1' } }],
  ]) {
    it(`opens nothing for ${name}`, () => {
      assert.equal(openEditorConfig(data), null);
    });
  }
});

describe('editorModalConfig', () => {
  it('passes the source so Mermaid Chart can import a deleted diagram, but not the image', () => {
    const config = { documentID: 'd1', projectID: 'p1', caption: '', size: 'Large', mcSourceCode: 'flowchart LR\n A-->B', diagramCode: 'PHN2Zy...' };
    assert.deepEqual(editorModalConfig(config), {
      documentID: 'd1',
      projectID: 'p1',
      caption: '',
      size: 'Large',
      mcSourceCode: 'flowchart LR\n A-->B',
    });
  });
});
