import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { diagramListItem, listMermaidChartDiagrams, prepareExistingDiagram } from './diagramList.js';

const baseURL = 'https://mc.example.test';
const documentID = '5f0b6f8e-1c2d-4e3f-9a8b-7c6d5e4f3a2b';
const json = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const svgResponse = (svg) => ({ ok: true, status: 200, text: async () => svg, headers: { get: () => null } });

function fakeMermaidChart(answers) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const path = url.replace(baseURL, '').split('?')[0];
    calls.push(path);
    return answers[path] ?? json(500, {});
  };
  return { calls, fetchImpl };
}

describe('diagramListItem', () => {
  it('skips documents without an id and names untitled ones', () => {
    assert.equal(diagramListItem({ title: 'x' }, { id: 'p' }), null);
    const item = diagramListItem({ documentID, title: '  ', updatedAt: '2026-01-02T00:00:00Z' }, { id: 'p', title: 'Docs' });
    assert.equal(item.title, 'Untitled diagram');
    assert.equal(item.projectID, 'p');
    assert.equal(item.projectTitle, 'Docs');
    assert.equal(item.updatedAt, Date.parse('2026-01-02T00:00:00Z'));
  });
});

describe('listMermaidChartDiagrams', () => {
  it('lists diagrams across projects, newest first', async () => {
    const { fetchImpl } = fakeMermaidChart({
      '/rest-api/projects': json(200, [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]),
      '/rest-api/projects/a/documents': json(200, [{ documentID: 'd1', title: 'Old', updatedAt: 1 }]),
      '/rest-api/projects/b/documents': json(200, [{ documentID: 'd2', title: 'New', updatedAt: 5 }]),
    });
    const result = await listMermaidChartDiagrams({ baseURL, token: 't', fetchImpl });
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.diagrams.map((d) => d.title), ['New', 'Old']);
  });

  it('keeps going when one project fails', async () => {
    const { fetchImpl } = fakeMermaidChart({
      '/rest-api/projects': json(200, [{ id: 'a' }, { id: 'b' }]),
      '/rest-api/projects/b/documents': json(200, [{ documentID: 'd2', title: 'Kept' }]),
    });
    const result = await listMermaidChartDiagrams({ baseURL, token: 't', fetchImpl });
    assert.deepEqual(result.diagrams.map((d) => d.title), ['Kept']);
  });

  it('reports a signed-out token', async () => {
    const { fetchImpl } = fakeMermaidChart({ '/rest-api/projects': json(401, {}) });
    assert.deepEqual(await listMermaidChartDiagrams({ baseURL, token: 't', fetchImpl }), { status: 'signed-out' });
  });
});

describe('prepareExistingDiagram', () => {
  it('returns the diagram as it is now in Mermaid Chart', async () => {
    const { fetchImpl } = fakeMermaidChart({
      [`/rest-api/documents/${documentID}`]: json(200, {
        documentID, projectID: 'p', major: 2, minor: 3, title: 'Flow', code: 'graph TD; A-->B',
      }),
      [`/raw/${documentID}`]: svgResponse('<svg/>'),
    });
    const result = await prepareExistingDiagram({ baseURL, token: 't', documentID, fetchImpl });
    assert.deepEqual(result, {
      status: 'ready',
      diagram: { documentID, projectID: 'p', major: 2, minor: 3, title: 'Flow', code: 'graph TD; A-->B', svg: '<svg/>' },
    });
  });

  it('reports a diagram the user can no longer open', async () => {
    const { fetchImpl } = fakeMermaidChart({ [`/rest-api/documents/${documentID}`]: json(403, {}) });
    assert.deepEqual(await prepareExistingDiagram({ baseURL, token: 't', documentID, fetchImpl }), { status: 'no-access' });
  });
});
