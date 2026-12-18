import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aiDiagramConfig,
  forgeMacroNode,
  insertIndexAfterText,
  insertNodeAfterText,
  isBeingEdited,
  isSvgMarkup,
} from './pageInsert.js';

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

const aiDiagram = {
  documentID: 'doc-1',
  projectID: 'p-1',
  major: 0,
  minor: 2,
  title: 'Order flow',
  code: 'flowchart TD\n A-->B',
  mcUpdatedAt: '2026-12-18T10:00:00Z',
};

test('an AI diagram goes in at Large, captioned with its title, with the SVG the dialog drew', () => {
  const config = aiDiagramConfig({
    diagram: aiDiagram,
    svg: '<svg>Ü</svg>',
    drawnCode: aiDiagram.code,
    ownerAccountId: 'acc-1',
    now: () => 7,
  });
  assert.deepEqual(config, {
    documentID: 'doc-1',
    projectID: 'p-1',
    major: 0,
    minor: 2,
    caption: 'Order flow',
    diagramCode: Buffer.from('<svg>Ü</svg>', 'utf8').toString('base64'),
    mcSourceCode: aiDiagram.code,
    mcUpdatedAt: '2026-12-18T10:00:00Z',
    mcDiagramType: 'flowchart',
    size: 'Large',
    ownerAccountId: 'acc-1',
    updatedAt: '7',
  });
});

test("an AI diagram drawn from other code than Mermaid Chart's has no last-saved time, so auto-sync updates it", () => {
  const config = aiDiagramConfig({ diagram: aiDiagram, svg: '<svg/>', drawnCode: 'flowchart LR\n A-->C' });
  assert.equal(config.mcSourceCode, 'flowchart LR\n A-->C');
  assert.equal('mcUpdatedAt' in config, false);
  assert.equal('ownerAccountId' in config, false);
});

test('an AI diagram over the macro budget is not inserted', () => {
  assert.equal(aiDiagramConfig({ diagram: aiDiagram, svg: `<svg>${'x'.repeat(1048576)}</svg>`, drawnCode: 'x' }), null);
});

test('a label cut mid-emoji still encodes instead of failing the insert', () => {
  const config = aiDiagramConfig({ diagram: aiDiagram, svg: '<svg>\ud83d</svg>', drawnCode: aiDiagram.code });
  assert.ok(config.diagramCode);
});

test('only SVG markup counts as the drawn diagram', () => {
  assert.equal(isSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), true);
  assert.equal(isSvgMarkup('  <svg>'), true);
  assert.equal(isSvgMarkup(undefined), false);
  assert.equal(isSvgMarkup(''), false);
  assert.equal(isSvgMarkup('<svgx>'), false);
  assert.equal(isSvgMarkup('data:image/png;base64,AAAA'), false);
});
