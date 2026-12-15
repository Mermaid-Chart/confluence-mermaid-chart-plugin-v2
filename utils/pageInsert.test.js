import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgeMacroNode, insertIndexAfterText, insertNodeAfterText, isBeingEdited } from './pageInsert.js';

const paragraph = (...texts) => ({
  type: 'paragraph',
  content: texts.flatMap((text, i) => (i ? [{ type: 'hardBreak' }, { type: 'text', text }] : [{ type: 'text', text }])),
});
const page = (...blocks) => ({ type: 'doc', version: 1, content: blocks });

test('the macro node points at this app, environment and the Create macro, with the config', () => {
  const node = forgeMacroNode({
    appId: 'ari:cloud:ecosystem::app/app-1',
    environmentId: 'ari:cloud:ecosystem::environment/app-1/env-1',
    environmentType: 'development',
    config: { documentID: 'doc-1' },
    localId: 'local-1',
  });
  assert.equal(node.type, 'extension');
  assert.equal(node.attrs.extensionType, 'com.atlassian.ecosystem');
  assert.equal(node.attrs.extensionKey, 'app-1/env-1/static/mermaid');
  assert.equal(node.attrs.localId, 'local-1');
  assert.deepEqual(node.attrs.parameters.guestParams, { documentID: 'doc-1' });
  assert.equal(node.attrs.parameters.extensionId, 'ari:cloud:ecosystem::extension/app-1/env-1/static/mermaid');
  assert.equal(node.attrs.parameters.forgeEnvironment, 'DEVELOPMENT');
});

test('bare ids work as well as ARIs; a missing environment is refused', () => {
  const node = forgeMacroNode({ appId: 'app-1', environmentId: 'env-1', config: {} });
  assert.equal(node.attrs.extensionKey, 'app-1/env-1/static/mermaid');
  assert.throws(() => forgeMacroNode({ appId: 'app-1', environmentId: '', config: {} }));
});

test('goes after the block holding the selection, ignoring case and spacing', () => {
  const adf = page(paragraph('Intro'), paragraph('A request is  reviewed', 'then shipped.'), paragraph('Outro'));
  assert.deepEqual(insertIndexAfterText(adf, 'request is reviewed\nthen SHIPPED'), { index: 2, found: true });
});

test('a selection across blocks goes after the block where it ends', () => {
  const adf = page(
    paragraph('Intro'),
    paragraph('Step one: the author writes the request and sends it on.'),
    { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Step two: the lead reviews it.')] }] },
    paragraph('Outro'),
  );
  const selected = 'the author writes the request and sends it on. Step two: the lead reviews it.';
  assert.deepEqual(insertIndexAfterText(adf, selected), { index: 3, found: true });
});

test('text that is not on the page, or no selection, goes at the end', () => {
  const adf = page(paragraph('Intro'), paragraph('Outro'));
  assert.deepEqual(insertIndexAfterText(adf, 'something else'), { index: 2, found: false });
  assert.deepEqual(insertIndexAfterText(adf, '  '), { index: 2, found: false });
});

test('insertNodeAfterText puts the node in place, also on an empty page', () => {
  const adf = page(paragraph('Intro'), paragraph('Outro'));
  insertNodeAfterText(adf, { type: 'extension' }, 'intro');
  assert.deepEqual(adf.content.map((b) => b.type), ['paragraph', 'extension', 'paragraph']);
  const empty = { type: 'doc', version: 1 };
  insertNodeAfterText(empty, { type: 'extension' }, 'intro');
  assert.deepEqual(empty.content, [{ type: 'extension' }]);
});

test('live docs and editor URLs count as being edited; a published page does not', () => {
  assert.equal(isBeingEdited({ contentSubtype: 'live' }), true);
  assert.equal(isBeingEdited({ location: 'https://x.atlassian.net/wiki/spaces/S/pages/edit-v2/123' }), true);
  assert.equal(isBeingEdited({ location: 'https://x.atlassian.net/wiki/pages/resumedraft.action?draftId=1' }), true);
  assert.equal(isBeingEdited({ location: 'https://x.atlassian.net/wiki/spaces/S/pages/123/Title' }), false);
  assert.equal(isBeingEdited({}), false);
});
