import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDiagramMessages, diagramTypeLabel, maxSourceChars, parseDiagramReply } from './aiPrompt.js';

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

test('buildDiagramMessages wraps the selection and adds the user prompt', () => {
  const messages = buildDiagramMessages({ text: 'Login then checkout', prompt: 'left to right' });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[1].content, /User request: left to right/);
  assert.match(messages[1].content, /<text>\nLogin then checkout\n<\/text>/);
});

test('buildDiagramMessages works from a prompt alone', () => {
  const messages = buildDiagramMessages({ text: '', prompt: 'CI pipeline with three stages' });
  assert.match(messages[1].content, /request below/);
  assert.doesNotMatch(messages[1].content, /<text>/);
});

test('buildDiagramMessages cuts long selections', () => {
  const messages = buildDiagramMessages({ text: 'a'.repeat(maxSourceChars + 500) });
  assert.ok(messages[1].content.length < maxSourceChars + 200);
});

test('buildDiagramMessages asks to update the current diagram', () => {
  const messages = buildDiagramMessages({
    text: 'x',
    prompt: 'show who signs off',
    current: 'flowchart TD\n A --> B',
  });
  assert.equal(messages.length, 4);
  assert.doesNotMatch(messages[1].content, /User request/);
  assert.equal(messages[2].role, 'assistant');
  assert.match(messages[3].content, /Update the diagram: show who signs off/);
});

test('buildDiagramMessages asks for a repair after a parse error', () => {
  const messages = buildDiagramMessages({
    text: 'x',
    previous: { code: 'flowchart TD\n A -->', error: 'Parse error on line 2' },
  });
  assert.equal(messages.length, 4);
  assert.match(messages[3].content, /Parse error on line 2/);
});

test('diagramTypeLabel names the diagram type and skips comments', () => {
  assert.equal(diagramTypeLabel('%% x\nflowchart LR\n A-->B'), 'Flowchart');
  assert.equal(diagramTypeLabel('sequenceDiagram'), 'Sequence diagram');
  assert.equal(diagramTypeLabel('stateDiagram-v2'), 'State diagram');
  assert.equal(diagramTypeLabel('nonsense'), '');
});
