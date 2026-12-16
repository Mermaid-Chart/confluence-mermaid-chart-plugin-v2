import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyDiagramToAdf, applySettingsToAdf } from '../shared/js/macroAdf.js';
import { editPageAdf, saveDiagramToPage, saveSettingsToPage } from './confluencePage.js';

const documentID = '5f0b6f8e-1c2d-4e3f-9a8b-7c6d5e4f3a2b';
const otherID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const apiBaseUrl = 'https://api.example.test/ex/confluence/cloud-1';
const svg = '<svg id="latest"></svg>';
const svgBase64 = Buffer.from(svg, 'utf8').toString('base64');

function forgeMacro(id, extra = {}) {
  return {
    type: 'extension',
    attrs: { parameters: { guestParams: { documentID: id, diagramCode: 'old', mcSourceCode: 'graph TD', ...extra } } },
  };
}

function pageWith(...macros) {
  return {
    id: '123',
    title: 'Architecture',
    version: { number: 7 },
    body: {
      atlas_doc_format: {
        value: JSON.stringify({ type: 'doc', version: 1, content: [{ type: 'paragraph' }, ...macros] }),
      },
    },
  };
}

/** A fetch that serves the page on GET and records PUTs; `putStatuses` answers each PUT in turn. */
function fakeConfluence({ page, getStatus = 200, putStatuses = [200] }) {
  const puts = [];
  const fetchImpl = async (url, options = {}) => {
    if (options.method === 'PUT') {
      puts.push({ url, body: JSON.parse(options.body) });
      const status = putStatuses[puts.length - 1] ?? 200;
      return { ok: status >= 200 && status < 300, status };
    }
    return { ok: getStatus === 200, status: getStatus, json: async () => page };
  };
  return { fetchImpl, puts };
}

const save = (fetchImpl, overrides = {}) =>
  saveDiagramToPage({
    apiBaseUrl,
    userToken: 'user-token',
    pageId: '123',
    documentID,
    code: 'flowchart LR',
    svg,
    fetchImpl,
    now: () => 1700000000000,
    ...overrides,
  });

describe('applyDiagramToAdf', () => {
  it('updates every macro linked to the diagram and leaves the others alone', () => {
    const adf = {
      type: 'doc',
      content: [
        forgeMacro(documentID),
        { type: 'layoutSection', content: [{ type: 'layoutColumn', content: [forgeMacro(documentID)] }] },
        forgeMacro(otherID),
      ],
    };
    const result = applyDiagramToAdf(adf, documentID, {
      diagramCode: 'new',
      mcSourceCode: 'flowchart LR',
      updatedAt: '1',
    });

    assert.deepEqual(result, { matched: 2, changed: 2 });
    assert.equal(adf.content[0].attrs.parameters.guestParams.diagramCode, 'new');
    assert.equal(adf.content[1].content[0].content[0].attrs.parameters.guestParams.mcSourceCode, 'flowchart LR');
    assert.equal(adf.content[2].attrs.parameters.guestParams.diagramCode, 'old');
  });

  it('updates macros saved by the Connect app in their { value } shape', () => {
    const adf = {
      type: 'doc',
      content: [{ type: 'extension', attrs: { parameters: { macroParams: { documentID: { value: documentID } } } } }],
    };
    applyDiagramToAdf(adf, documentID, { diagramCode: 'new', mcSourceCode: 'graph', updatedAt: '1' });
    assert.deepEqual(adf.content[0].attrs.parameters.macroParams.diagramCode, { value: 'new' });
  });
});

describe('applyDiagramToAdf on page load', () => {
  const latest = { diagramCode: 'new', mcSourceCode: 'flowchart LR', updatedAt: '1', mcUpdatedAt: '2026-12-11T10:00:00.000Z' };

  it('stores Mermaid Chart\'s last-saved time with the diagram', () => {
    const adf = { type: 'doc', content: [forgeMacro(documentID)] };
    applyDiagramToAdf(adf, documentID, latest, { auto: true });
    assert.equal(adf.content[0].attrs.parameters.guestParams.mcUpdatedAt, latest.mcUpdatedAt);
  });

  it('leaves a diagram whose auto-sync is off, however Confluence stored the setting', () => {
    const adf = {
      type: 'doc',
      content: [forgeMacro(documentID, { autoSync: false }), forgeMacro(documentID, { autoSync: 'false' }), forgeMacro(documentID)],
    };
    assert.deepEqual(applyDiagramToAdf(adf, documentID, latest, { auto: true }), { matched: 3, changed: 1 });
    assert.equal(adf.content[0].attrs.parameters.guestParams.diagramCode, 'old');
    assert.equal(adf.content[1].attrs.parameters.guestParams.diagramCode, 'old');
    assert.equal(adf.content[2].attrs.parameters.guestParams.diagramCode, 'new');
  });

  it('leaves the diagrams of an owner who turned auto-sync off everywhere, unless switched on since', () => {
    const owner = { accountId: 'user-a', autoSync: false, at: 2000 };
    const adf = {
      type: 'doc',
      content: [
        forgeMacro(documentID, { ownerAccountId: 'user-a' }),
        forgeMacro(documentID, { ownerAccountId: 'user-a', autoSync: true, autoSyncAt: '3000' }),
        forgeMacro(documentID, { ownerAccountId: 'user-b' }),
      ],
    };
    assert.deepEqual(applyDiagramToAdf(adf, documentID, latest, { auto: true, owner }), { matched: 3, changed: 2 });
    assert.equal(adf.content[0].attrs.parameters.guestParams.diagramCode, 'old');
  });

  it('still updates a diagram with auto-sync off when someone presses Sync', () => {
    const adf = { type: 'doc', content: [forgeMacro(documentID, { autoSync: false })] };
    assert.deepEqual(applyDiagramToAdf(adf, documentID, latest), { matched: 1, changed: 1 });
  });

  it('saves a newer Mermaid Chart time even when the drawing is the same', () => {
    const adf = { type: 'doc', content: [forgeMacro(documentID, { diagramCode: 'new', mcSourceCode: 'flowchart LR' })] };
    assert.deepEqual(applyDiagramToAdf(adf, documentID, latest, { auto: true }), { matched: 1, changed: 1 });
  });
});

describe('saveDiagramToPage', () => {
  it('saves the new diagram as the next page version', async () => {
    const { fetchImpl, puts } = fakeConfluence({ page: pageWith(forgeMacro(documentID)) });

    assert.equal(await save(fetchImpl), 'saved');
    assert.equal(puts.length, 1);
    assert.equal(puts[0].url, `${apiBaseUrl}/wiki/api/v2/pages/123`);
    assert.equal(puts[0].body.version.number, 8);
    const saved = JSON.parse(puts[0].body.body.value).content[1].attrs.parameters.guestParams;
    assert.deepEqual(
      { diagramCode: saved.diagramCode, mcSourceCode: saved.mcSourceCode, updatedAt: saved.updatedAt },
      { diagramCode: svgBase64, mcSourceCode: 'flowchart LR', updatedAt: '1700000000000' },
    );
  });

  it('does not create a page version when the diagram is already up to date', async () => {
    const page = pageWith(forgeMacro(documentID, { diagramCode: svgBase64, mcSourceCode: 'flowchart LR' }));
    const { fetchImpl, puts } = fakeConfluence({ page });
    assert.equal(await save(fetchImpl), 'unchanged');
    assert.equal(puts.length, 0);
  });

  it('reports a page that no longer holds the macro', async () => {
    const { fetchImpl } = fakeConfluence({ page: pageWith(forgeMacro(otherID)) });
    assert.equal(await save(fetchImpl), 'not-on-page');
  });

  it('reports a user who cannot edit the page', async () => {
    const { fetchImpl } = fakeConfluence({ page: pageWith(forgeMacro(documentID)), putStatuses: [403] });
    assert.equal(await save(fetchImpl), 'no-page-access');
  });

  it('retries once on the newest version when the page changed meanwhile', async () => {
    const { fetchImpl, puts } = fakeConfluence({
      page: pageWith(forgeMacro(documentID)),
      putStatuses: [409, 200],
    });
    assert.equal(await save(fetchImpl), 'saved');
    assert.equal(puts.length, 2);
  });

  it('refuses a diagram over the macro size budget without calling Confluence', async () => {
    const { fetchImpl, puts } = fakeConfluence({ page: pageWith(forgeMacro(documentID)) });
    assert.equal(await save(fetchImpl, { svg: `<svg>${'x'.repeat(800000)}</svg>` }), 'too-large');
    assert.equal(puts.length, 0);
  });

  it('rejects a page ID that is not numeric', async () => {
    const { fetchImpl, puts } = fakeConfluence({ page: pageWith(forgeMacro(documentID)) });
    assert.equal(await save(fetchImpl, { pageId: '../spaces' }), 'error');
    assert.equal(puts.length, 0);
  });

  it('saves from the browser through requestConfluence, which signs each call itself', async () => {
    const { fetchImpl, puts } = fakeConfluence({ page: pageWith(forgeMacro(documentID)) });
    const calls = [];
    const requestConfluence = (url, options = {}) => {
      calls.push({ url, headers: options.headers });
      return fetchImpl(url, options);
    };
    // Drawn in the browser: text outside ASCII must still be stored as UTF-8 base64.
    const drawn = '<svg><text>Café → 日本</text></svg>';

    assert.equal(await save(requestConfluence, { apiBaseUrl: '', userToken: undefined, svg: drawn }), 'saved');
    assert.ok(calls.every(({ url }) => url.startsWith('/wiki/api/v2/pages/123')));
    assert.ok(calls.every(({ headers }) => !('Authorization' in headers)));
    const saved = JSON.parse(puts[0].body.body.value).content[1].attrs.parameters.guestParams;
    assert.equal(saved.diagramCode, Buffer.from(drawn, 'utf8').toString('base64'));
  });
});

describe('applySettingsToAdf', () => {
  const settings = { size: 'Large', caption: 'Release flow', autoSync: false };
  const withLocalId = (macro, localId) => ({ ...macro, attrs: { ...macro.attrs, localId } });

  it('changes only the macro the settings were opened from', () => {
    const adf = { type: 'doc', content: [withLocalId(forgeMacro(documentID), 'one'), withLocalId(forgeMacro(documentID), 'two')] };
    assert.deepEqual(applySettingsToAdf(adf, { localId: 'two', documentID }, settings), { matched: 1, changed: 1 });
    assert.equal(adf.content[0].attrs.parameters.guestParams.caption, undefined);
    assert.equal(adf.content[1].attrs.parameters.guestParams.caption, 'Release flow');
    assert.equal(adf.content[1].attrs.parameters.guestParams.autoSync, false);
    assert.equal(adf.content[1].attrs.parameters.guestParams.diagramCode, 'old');
  });

  it('finds the macro by the localId in its parameters too', () => {
    const macro = forgeMacro(documentID);
    macro.attrs.parameters.localId = 'ctx';
    assert.deepEqual(applySettingsToAdf({ type: 'doc', content: [macro] }, { localId: 'ctx', documentID }, settings), { matched: 1, changed: 1 });
  });

  it('falls back to the diagram when no macro has the frame localId', () => {
    const adf = { type: 'doc', content: [forgeMacro(documentID), forgeMacro(otherID)] };
    assert.deepEqual(applySettingsToAdf(adf, { localId: 'missing', documentID }, settings), { matched: 1, changed: 1 });
    assert.equal(adf.content[1].attrs.parameters.guestParams.size, undefined);
  });

  it('writes macros saved by the Connect app in their { value } shape', () => {
    const macro = { type: 'extension', attrs: { localId: 'c', parameters: { macroParams: { documentID: { value: documentID } } } } };
    applySettingsToAdf({ type: 'doc', content: [macro] }, { localId: 'c', documentID }, settings);
    assert.deepEqual(macro.attrs.parameters.macroParams.size, { value: 'Large' });
  });

  it('reports nothing changed when the settings are already saved', () => {
    const adf = { type: 'doc', content: [withLocalId(forgeMacro(documentID, settings), 'one')] };
    assert.deepEqual(applySettingsToAdf(adf, { localId: 'one', documentID }, settings), { matched: 1, changed: 0 });
  });
});

describe('saveSettingsToPage', () => {
  it('saves the settings as the next page version', async () => {
    const { fetchImpl, puts } = fakeConfluence({ page: pageWith(forgeMacro(documentID)) });
    const saved = await saveSettingsToPage({
      apiBaseUrl, userToken: 'user-token', pageId: '123', localId: 'x', documentID, settings: { caption: 'New' }, fetchImpl,
    });
    assert.equal(saved, 'saved');
    assert.equal(puts[0].body.version.number, 8);
    assert.match(puts[0].body.body.value, /"caption":"New"/);
  });
});

describe('editPageAdf', () => {
  it('does not save a page without a title', async () => {
    const page = { ...pageWith(forgeMacro(documentID)), title: '' };
    const { fetchImpl, puts } = fakeConfluence({ page });
    const status = await editPageAdf({
      apiBaseUrl,
      userToken: 'u',
      pageId: '123',
      edit: () => 'changed',
      fetchImpl,
    });
    assert.equal(status, 'untitled-page');
    assert.equal(puts.length, 0);
  });
});

describe('editPageAdf refuseWhileEditing', () => {
  /** Serves the page, and on get-draft=true the given draft (or a 404 without one). */
  function withDraft(page, draft) {
    const puts = [];
    const fetchImpl = async (url, options = {}) => {
      if (options.method === 'PUT') {
        puts.push(url);
        return { ok: true, status: 200 };
      }
      if (url.includes('get-draft=true')) {
        return draft ? { ok: true, status: 200, json: async () => draft } : { ok: false, status: 404 };
      }
      return { ok: true, status: 200, json: async () => page };
    };
    return { fetchImpl, puts };
  }
  const edit = (fetchImpl) =>
    editPageAdf({
      apiBaseUrl,
      userToken: 'user-token',
      pageId: '123',
      message: 'test',
      refuseWhileEditing: true,
      edit: () => 'changed',
      fetchImpl,
    });

  it('saves a published page whose draft matches it, or that has no draft', async () => {
    const page = pageWith();
    for (const draft of [{ ...page, status: 'draft' }, null]) {
      const { fetchImpl, puts } = withDraft(page, draft);
      assert.equal(await edit(fetchImpl), 'saved');
      assert.equal(puts.length, 1);
    }
  });

  it('leaves a page with unpublished changes alone', async () => {
    const page = pageWith();
    const draft = { ...pageWith(forgeMacro(otherID)), status: 'draft' };
    const { fetchImpl, puts } = withDraft(page, draft);
    assert.equal(await edit(fetchImpl), 'editing');
    assert.equal(puts.length, 0);
  });

  it('leaves a live doc alone', async () => {
    const { fetchImpl, puts } = withDraft({ ...pageWith(), subtype: 'live' }, null);
    assert.equal(await edit(fetchImpl), 'editing');
    assert.equal(puts.length, 0);
  });
});
