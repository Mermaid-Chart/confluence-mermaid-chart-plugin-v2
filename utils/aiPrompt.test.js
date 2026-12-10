import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChatMessage, diagramTypeLabel, maxSourceChars, parseDiagramReply } from './aiPrompt.js';

test('parseDiagramReply takes the title line out of the source', () => {
  const reply = '%% title: Release approval flow\nflowchart LR\n  A --> B\n';
  assert.deepEqual(parseDiagramReply(reply), {
    code: 'flowchart LR\n  A --> B',
    title: 'Release approval flow',
  });
});

test('parseDiagramReply drops a code fence and surrounding text', () => {
  const reply = 'Here you go:\n```mermaid\n%% title: Login\nsequenceDiagram\n  A->>B: hi\n```\nDone.';
  assert.deepEqual(parseDiagramReply(reply), { code: 'sequenceDiagram\n  A->>B: hi', title: 'Login' });
});

test('parseDiagramReply finds a title written before the fence', () => {
  const reply = '%% title: "Order flow"\n```mermaid\nflowchart TD\n  A --> B\n```';
  assert.deepEqual(parseDiagramReply(reply), { code: 'flowchart TD\n  A --> B', title: 'Order flow' });
});

test('parseDiagramReply joins text content parts and copes with no title', () => {
  const parts = [
    { type: 'text', text: 'flowchart LR\n' },
    { type: 'text', text: '  A --> B' },
  ];
  assert.deepEqual(parseDiagramReply(parts), { code: 'flowchart LR\n  A --> B', title: '' });
});

test('parseDiagramReply copes with an empty reply', () => {
  assert.deepEqual(parseDiagramReply(undefined), { code: '', title: '' });
});

test('parseDiagramReply treats prose without a diagram as no diagram', () => {
  assert.deepEqual(parseDiagramReply('Sorry, I need more detail to draw this.'), { code: '', title: '' });
});

test('buildChatMessage wraps the selection and adds the user prompt', () => {
  const message = buildChatMessage({ text: 'Login then checkout', prompt: 'left to right' });
  assert.match(message, /^Draw a Mermaid diagram of the Confluence page text below\. left to right/);
  assert.match(message, /<text>\nLogin then checkout\n<\/text>/);
  assert.match(message, /%% title:/);
});

test('buildChatMessage works from a prompt alone', () => {
  const message = buildChatMessage({ text: '', prompt: 'a login sequence' });
  assert.match(message, /^Draw a Mermaid diagram: a login sequence/);
  assert.doesNotMatch(message, /<text>\n/);
});

test('buildChatMessage asks for an update without resending the selection', () => {
  const message = buildChatMessage({ text: 'Login then checkout', prompt: 'add a payment step', updating: true });
  assert.match(message, /^Update the current diagram: add a payment step\./);
  assert.doesNotMatch(message, /<text>\n/);
});

test('buildChatMessage cuts very long selections', () => {
  const message = buildChatMessage({ text: 'x'.repeat(maxSourceChars + 500) });
  assert.ok(message.length < maxSourceChars + 2000);
});

test('diagramTypeLabel names common types', () => {
  assert.equal(diagramTypeLabel('%% title: x\nflowchart LR\nA-->B'), 'Flowchart');
  assert.equal(diagramTypeLabel('sequenceDiagram'), 'Sequence diagram');
});
