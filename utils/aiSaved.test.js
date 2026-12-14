import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { prepareSavedDiagram, savedEntryFromBody, savedKey } from './aiSaved.js';
import { createMermaidChartDiagram, mermaidChartEditUrl } from './mermaidChartDiagrams.js';

const baseURL = 'https://mc.example.test';
const documentID = '5f0b6f8e-1c2d-4e3f-9a8b-7c6d5e4f3a2b';
const json = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const svgResponse = (svg) => ({ ok: true, status: 200, text: async () => svg, headers: { get: () => null } });

/** A fetch that answers "METHOD /path" from `answers` and records every call. */
function fakeMermaidChart(answers) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    const path = url.replace(baseURL, '').split('?')[0];
    calls.push({ method, path, body: options.body && JSON.parse(options.body) });
    return answers[`${method} ${path}`] ?? json(500, {});
  };
  return { calls, fetchImpl };
}

describe('savedEntryFromBody', () => {
  it('keeps code, title, preview and a valid documentID', () => {
    const entry = savedEntryFromBody(
      { code: ' flowchart TD ', title: ' Release flow ', previewSvg: '<svg/>', documentID },
      () => 42,
    );
    assert.deepEqual(entry, { code: 'flowchart TD', title: 'Release flow', previewSvg: '<svg/>', savedAt: 42, documentID });
  });

  it('names an untitled diagram and drops a bad documentID and an oversized preview', () => {
    const entry = savedEntryFromBody({ code: 'pie', documentID: '../x', previewSvg: 'x'.repeat(300000) });
    assert.equal(entry.title, 'Mermaid diagram');
    assert.equal(entry.previewSvg, '');
    assert.equal(entry.documentID, undefined);
  });

  it('refuses a body without code', () => {
    assert.equal(savedEntryFromBody({ title: 'x' }), null);
    assert.equal(savedEntryFromBody(undefined), null);
  });
});

describe('savedKey', () => {
  it('separates sites, pages and users', () => {
    assert.equal(savedKey({ installation: 'i', pageId: '1', accountId: 'a' }), 'ai-saved:i:1:a');
  });
});

describe('createMermaidChartDiagram', () => {
  it('creates the diagram in the first project and sets its code', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({
      'GET /rest-api/projects': json(200, [{ id: 'p1' }, { id: 'p2' }]),
      'POST /rest-api/projects/p1/documents': json(200, { documentID: 'd1', projectID: 'p1', major: 0, minor: 1 }),
      'PUT /rest-api/documents/d1': json(200, {}),
    });
    const result = await createMermaidChartDiagram({ baseURL, token: 't', code: 'flowchart TD', title: 'T', fetchImpl });
    assert.deepEqual(result, { status: 'created', documentID: 'd1', projectID: 'p1', major: 0, minor: 1 });
    assert.equal(calls[2].body.code, 'flowchart TD');
    assert.equal(calls[2].body.title, 'T');
  });

  it('reports a signed-out token', async () => {
    const { fetchImpl } = fakeMermaidChart({ 'GET /rest-api/projects': json(401, {}) });
    const result = await createMermaidChartDiagram({ baseURL, token: 't', code: 'x', fetchImpl });
    assert.equal(result.status, 'signed-out');
  });

  it('deletes the new diagram when setting its code fails', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({
      'GET /rest-api/projects': json(200, [{ id: 'p1' }]),
      'POST /rest-api/projects/p1/documents': json(200, { documentID: 'd1' }),
      'PUT /rest-api/documents/d1': json(200, { result: 'failed' }),
      'DELETE /rest-api/documents/d1': json(200, {}),
    });
    const result = await createMermaidChartDiagram({ baseURL, token: 't', code: 'x', fetchImpl });
    assert.equal(result.status, 'error');
    assert.equal(calls.at(-1).method, 'DELETE');
  });
});

describe('prepareSavedDiagram', () => {
  it('creates a diagram from the saved code and returns its drawing', async () => {
    const { fetchImpl } = fakeMermaidChart({
      'GET /rest-api/projects': json(200, [{ id: 'p1' }]),
      [`POST /rest-api/projects/p1/documents`]: json(200, { documentID, projectID: 'p1', major: 0, minor: 1 }),
      [`PUT /rest-api/documents/${documentID}`]: json(200, {}),
      [`GET /rest-api/documents/${documentID}`]: json(200, { code: 'flowchart TD\n A-->B' }),
      [`GET /raw/${documentID}`]: svgResponse('<svg id="d"/>'),
    });
    const result = await prepareSavedDiagram({
      entry: { code: 'flowchart TD\n A-->B', title: 'Flow' },
      baseURL,
      token: 't',
      fetchImpl,
    });
    assert.equal(result.status, 'ready');
    assert.deepEqual(result.diagram, {
      documentID,
      projectID: 'p1',
      major: 0,
      minor: 1,
      title: 'Flow',
      code: 'flowchart TD\n A-->B',
      svg: '<svg id="d"/>',
    });
  });

  it('reuses the diagram opened in the editor, with its latest code', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({
      [`GET /rest-api/documents/${documentID}`]: json(200, { projectID: 'p9', major: 1, minor: 3, code: 'edited' }),
      [`GET /raw/${documentID}`]: svgResponse('<svg/>'),
    });
    const result = await prepareSavedDiagram({
      entry: { code: 'original', title: 'Flow', documentID },
      baseURL,
      token: 't',
      fetchImpl,
    });
    assert.equal(result.status, 'ready');
    assert.equal(result.diagram.code, 'edited');
    assert.equal(result.diagram.projectID, 'p9');
    assert.ok(!calls.some((call) => call.method === 'POST'));
  });

  it('removes the diagram it created when Mermaid Chart cannot draw it', async () => {
    const { calls, fetchImpl } = fakeMermaidChart({
      'GET /rest-api/projects': json(200, [{ id: 'p1' }]),
      'POST /rest-api/projects/p1/documents': json(200, { documentID, projectID: 'p1' }),
      [`PUT /rest-api/documents/${documentID}`]: json(200, {}),
      [`GET /rest-api/documents/${documentID}`]: json(200, { code: 'x' }),
      [`GET /raw/${documentID}`]: json(500, {}),
      [`DELETE /rest-api/documents/${documentID}`]: json(200, {}),
    });
    const result = await prepareSavedDiagram({ entry: { code: 'x', title: 'T' }, baseURL, token: 't', fetchImpl });
    assert.equal(result.status, 'render-error');
    assert.equal(calls.at(-1).method, 'DELETE');
  });
});

describe('mermaidChartEditUrl', () => {
  it('points at the version in the editor', () => {
    assert.equal(
      mermaidChartEditUrl(baseURL, { projectID: 'p1', documentID: 'd1', major: 0, minor: 1 }),
      `${baseURL}/app/projects/p1/diagrams/d1/version/v0.1/edit`,
    );
  });
});
