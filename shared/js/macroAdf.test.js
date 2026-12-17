import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoSyncValueMessage, isAutoSyncOn, withMacroConfig } from './macroAdf.js';

const config = {
  documentID: 'doc-1',
  diagramCode: 'PHN2Zz4=',
  mcSourceCode: 'flowchart LR\n A-->B',
  caption: 'New',
  size: 'Large',
  updatedAt: '1796728457177',
};

test('a Forge macro gets the new config in guestParams, the rest of the node kept', () => {
  const node = {
    type: 'extension',
    attrs: {
      extensionKey: 'app/env/static/mermaid',
      localId: 'abc',
      parameters: {
        localId: 'abc',
        extensionTitle: 'Mermaid Chart',
        guestParams: { documentID: 'doc-1', diagramCode: 'old', caption: 'Old', __bodyContent: 'legacy' },
      },
    },
  };
  const next = withMacroConfig(node, config);
  assert.deepEqual(next.attrs.parameters.guestParams, config);
  assert.equal(next.attrs.parameters.extensionTitle, 'Mermaid Chart');
  assert.equal(next.attrs.localId, 'abc');
  // The node read from Confluence is left as it was.
  assert.equal(node.attrs.parameters.guestParams.diagramCode, 'old');
});

test('a macro saved by the old Connect app gets guestParams and its macroParams updated', () => {
  const node = {
    type: 'extension',
    attrs: { parameters: { macroParams: { documentID: { value: 'doc-1' }, diagramCode: { value: 'old' } } } },
  };
  const next = withMacroConfig(node, config);
  assert.deepEqual(next.attrs.parameters.guestParams, config);
  assert.deepEqual(next.attrs.parameters.macroParams.diagramCode, { value: 'PHN2Zz4=' });
  assert.deepEqual(next.attrs.parameters.macroParams.caption, { value: 'New' });
});

test('anything that is not a macro node is refused', () => {
  assert.throws(() => withMacroConfig(null, config));
  assert.throws(() => withMacroConfig({ type: 'paragraph' }, config));
});

test('a diagram follows its own auto-sync switch while its owner has no global one', () => {
  assert.equal(isAutoSyncOn({}, null), true);
  assert.equal(isAutoSyncOn({ autoSync: 'false' }, null), false);
});

test("the owner's global auto-sync wins over an older switch on the diagram", () => {
  assert.equal(isAutoSyncOn({ autoSync: true }, { autoSync: false, at: 2000 }), false);
  assert.equal(isAutoSyncOn({ autoSync: true, autoSyncAt: '1000' }, { autoSync: false, at: 2000 }), false);
  assert.equal(isAutoSyncOn({ autoSync: false, autoSyncAt: '1000' }, { autoSync: true, at: 2000 }), true);
});

test('a diagram switched on after its owner turned auto-sync off everywhere syncs again', () => {
  assert.equal(isAutoSyncOn({ autoSync: true, autoSyncAt: '3000' }, { autoSync: false, at: 2000 }), true);
});

test('the editor is told the saved global auto-sync, or null when the user never set one', () => {
  assert.deepEqual(autoSyncValueMessage({ autoSync: false, at: 2000 }), {
    action: 'autoSyncValue',
    data: { autoSync: false },
  });
  assert.deepEqual(autoSyncValueMessage({ autoSync: true, at: 1 }).data, { autoSync: true });
  assert.deepEqual(autoSyncValueMessage({}).data, { autoSync: null });
  assert.deepEqual(autoSyncValueMessage(null).data, { autoSync: null });
});
