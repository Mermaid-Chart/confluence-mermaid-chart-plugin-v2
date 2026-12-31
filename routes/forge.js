import {
  draftKey,
  draftTtlSeconds,
  isPageId,
  prepareSavedDiagram,
  savedEntryFromBody,
  savedKey,
  savedTtlSeconds,
} from '../utils/aiSaved.js';
import { editPageAdf, saveSettingsToPage } from '../utils/confluencePage.js';
import { listMermaidChartDiagrams, prepareExistingDiagram } from '../utils/diagramList.js';
import { fetchLatestDiagram } from '../utils/diagramSync.js';
import { requireForgeInvocation } from '../utils/forgeAuth.js';
import { aiDiagramConfig, forgeMacroNode, insertNodeAfterText, isBeingEdited, isSvgMarkup } from '../utils/pageInsert.js';
import { encryptStoredToken, fetchForgeUserToken, saveForgeUserToken } from '../utils/forgeUserProps.js';
import { generateWithMermaidAi, isDocumentID, repairWithMermaidAi } from '../utils/mermaidAi.js';
import {
  createMermaidChartDiagram,
  deleteMermaidChartDiagram,
  markInsertedInConfluence,
  mermaidChartEditUrl,
  setMermaidChartDiagramCode,
} from '../utils/mermaidChartDiagrams.js';

const MC_BASE_URL = process.env.MC_BASE_URL || 'https://mermaid.ai';
// The Size choices in the Settings panel (shared/js/constatnts.js IMAGE_SIZES).
const SETTINGS_SIZES = new Set(['Extra Small', 'Small', 'Medium', 'Large', 'Extra Large']);

/**
 * Forge Remote routes, called from the Custom UI editor through invokeRemote.
 */
export default function forgeRoutes(app, mermaidAPI) {
  app.get('/forge/editor-init', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      let accessToken = '';
      let user = null;

      try {
        accessToken = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
        [user] = accessToken
          ? await Promise.all([
              mermaidAPI.getUser(accessToken),
              encryptStoredToken({ apiBaseUrl, accountId, userToken }),
            ])
          : [null];
      } catch (e) {
        console.error({ err: e.message }, 'editor-init: existing token check failed');
        accessToken = '';
        user = null;
      }

      const auth = user
        ? {}
        : await mermaidAPI.getAuthorizationData({
            trackingParams: {
              utm_source: 'mermaid_chart_confluence_plugin',
              utm_medium: 'confluence',
              utm_campaign: 'confluence_plugin',
            },
          });

      return res.json({
        MC_BASE_URL,
        mcAccessToken: user ? accessToken : '',
        loginURL: auth.url || '',
        loginState: auth.state || '',
        user,
      });
    } catch (e) {
      console.error({ err: e.message }, 'editor-init failed');
      return res.status(500).json({ error: 'editor-init failed' });
    }
  });

  app.get('/forge/check_token', requireForgeInvocation, async (req, res) => {
    try {
      if (!req.query.state) {
        return res.status(404).json({ error: 'Missing state' });
      }

      const token = await mermaidAPI.getToken(req.query.state);
      if (!token) {
        return res.status(404).json({ error: 'Token not ready' });
      }
      const user = await mermaidAPI.getUser(token);
      const { accountId, apiBaseUrl, userToken } = req.forge;

      try {
        await saveForgeUserToken({
          apiBaseUrl,
          accountId,
          userToken,
          token,
        });
        // Drop the sign-in state only once the token is saved, so a failed save can be retried.
        await mermaidAPI.delToken(req.query.state);
        return res.json({ token, user });
      } catch (e) {
        console.error({ err: e.message }, 'check_token: save failed');
        return res.status(503).json({ error: 'Failed to save token' });
      }
    } catch (e) {
      console.error({ err: e.message }, 'check_token failed');
      return res.status(500).json({ error: 'check_token failed' });
    }
  });

  // Sync on the diagram (the button, once on page load, and the editor's Save): what the plugin needs
  // to draw the diagram as it is now in Mermaid Chart (code, positions, the user's theme), fetched
  // with the signed-in user's token. `since` is Mermaid Chart's last-saved time stored on the page:
  // when it still matches, the answer is 'unchanged'. The viewer draws the SVG and saves it into
  // the page or the draft itself.
  app.post('/forge/sync', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      const token = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      const documentID = String(req.query.documentID ?? '');
      const since = String(req.query.since ?? '');
      const latest = await fetchLatestDiagram({ baseURL: MC_BASE_URL, token, documentID, since });
      // `insert=1`: the Recent Mermaid diagram command inserts what it syncs. Other syncs refresh a diagram already on a page.
      if (req.query.insert === '1' && latest.status === 'synced') {
        await markInsertedInConfluence({ baseURL: MC_BASE_URL, token, documentID });
      }
      return res.json(latest);
    } catch (e) {
      console.error({ err: e.message }, 'sync failed');
      return res.status(500).json({ error: 'sync failed' });
    }
  });

  // The Settings panel on a published page: saves size, caption and auto-sync into this macro with
  // the reader's Confluence token (no Mermaid Chart sign-in needed). In the page editor the viewer
  // writes them into the draft itself.
  app.post('/forge/settings', requireForgeInvocation, async (req, res) => {
    try {
      const { apiBaseUrl, userToken } = req.forge;
      // editPageAdf sends no Authorization without a token (the viewer's requestConfluence case).
      if (!userToken) {
        return res.status(401).json({ error: 'Missing Confluence user token' });
      }
      const { size, caption = '', autoSync, autoSyncAt = '' } = req.query;
      if (
        !SETTINGS_SIZES.has(size) ||
        typeof caption !== 'string' ||
        caption.length > 500 ||
        !['true', 'false'].includes(autoSync) ||
        !/^\d{0,15}$/.test(autoSyncAt)
      ) {
        return res.status(400).json({ error: 'invalid settings' });
      }
      const saved = await saveSettingsToPage({
        apiBaseUrl,
        userToken,
        pageId: String(req.query.pageId ?? ''),
        localId: String(req.query.localId ?? ''),
        documentID: String(req.query.documentID ?? ''),
        // autoSyncAt: when the switch last changed, so it wins over an older global one.
        settings: { size, caption, autoSync: autoSync === 'true', ...(autoSyncAt && { autoSyncAt }) },
      });
      return res.json({ status: saved });
    } catch (e) {
      console.error({ err: e.message }, 'saving diagram settings failed');
      return res.status(500).json({ error: 'saving settings failed' });
    }
  });

  // "Insert Mermaid diagram" search (design 19b): the user's Mermaid Chart diagrams.
  app.get('/forge/diagrams', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      const token = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      return res.json(await listMermaidChartDiagrams({ baseURL: MC_BASE_URL, token }));
    } catch (e) {
      console.error({ err: e.message }, 'listing diagrams failed');
      return res.status(500).json({ error: 'listing diagrams failed' });
    }
  });

  // Insert from the search: the picked diagram as it is now, as macro config.
  app.post('/forge/diagrams/use', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      const token = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      const documentID = String(req.query.documentID ?? '');
      const prepared = await prepareExistingDiagram({ baseURL: MC_BASE_URL, token, documentID });
      if (prepared.status === 'ready') {
        await markInsertedInConfluence({ baseURL: MC_BASE_URL, token, documentID });
      }
      return res.json(prepared);
    } catch (e) {
      console.error({ err: e.message }, 'using diagram failed');
      return res.status(500).json({ error: 'using diagram failed' });
    }
  });

  // AI diagrams from selected page text. The dialog saves the diagram for the page instead of
  // inserting it (Forge apps can't insert at a selection); /mermaid on that page then offers it.
  const store = mermaidAPI.store;
  const installationOf = (req) =>
    req.forge.payload?.app?.installationId || req.forge.payload?.context?.cloudId || 'site';
  const keyFor = (req, pageId) =>
    savedKey({ installation: installationOf(req), pageId, accountId: req.forge.accountId });
  const draftKeyFor = (req, documentID) =>
    draftKey({ installation: installationOf(req), accountId: req.forge.accountId, documentID });

  // Each user's global auto-sync (Mermaid Chart's "Default diagram settings", sent by the editor). It
  // decides for the diagrams they added (macro ownerAccountId) unless a diagram's own switch changed
  // later (shared/js/macroAdf.js isAutoSyncOn), so `at` moves only when the value changes.
  const autoSyncKey = (req, accountId) => `auto-sync:${installationOf(req)}:${accountId}`;
  app.post('/forge/auto-sync', requireForgeInvocation, async (req, res) => {
    try {
      const { autoSync } = req.body ?? {};
      if (typeof autoSync !== 'boolean') {
        return res.status(400).json({ error: 'invalid auto-sync' });
      }
      const key = autoSyncKey(req, req.forge.accountId);
      const saved = await store.get(key);
      if (saved?.autoSync !== autoSync) {
        await store.set(key, { autoSync, at: Date.now() });
      }
      return res.json({ status: 'saved' });
    } catch (e) {
      console.error({ err: e.message }, 'saving global auto-sync failed');
      return res.status(500).json({ error: 'saving auto-sync failed' });
    }
  });

  // The global auto-sync of the user who added a diagram, for the page-load sync ({} when never set).
  app.get('/forge/auto-sync', requireForgeInvocation, async (req, res) => {
    try {
      const owner = String(req.query.owner ?? '');
      if (!/^[\w:-]{1,128}$/.test(owner)) {
        return res.status(400).json({ error: 'invalid owner' });
      }
      return res.json((await store.get(autoSyncKey(req, owner))) ?? {});
    } catch (e) {
      console.error({ err: e.message }, 'reading global auto-sync failed');
      return res.status(500).json({ error: 'reading auto-sync failed' });
    }
  });
  /** True when `documentID` is a draft the dialog made for this user and nobody kept yet. */
  const isDraft = async (req, documentID) =>
    isDocumentID(documentID) && Boolean(await store.get(draftKeyFor(req, documentID)));
  const userMcToken = (req) => {
    const { accountId, apiBaseUrl, userToken } = req.forge;
    return fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
  };

  // The events of src/forge/editor/analytics.js: sent to Mermaid Chart's plugin pulse as the user's
  // Mermaid Chart account, or as the browser's `anonymousID` when they aren't signed in there.
  app.post('/forge/track', requireForgeInvocation, async (req, res) => {
    const { eventName, eventID, props, anonymousID } = req.body ?? {};
    const token = await userMcToken(req).catch(() => '');
    const user = token ? await mermaidAPI.getUser(token).catch(() => null) : null;
    const analyticsID = user?.analyticsID || anonymousID;
    if (typeof eventName !== 'string' || typeof eventID !== 'string' || !/^[\w-]{1,64}$/.test(String(analyticsID ?? ''))) {
      return res.status(400).json({ error: 'invalid event' });
    }
    try {
      const response = await fetch(`${MC_BASE_URL}/rest-api/plugins/pulse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(props && typeof props === 'object' ? props : {}),
          analyticsID,
          eventName,
          eventID,
          pluginSource: 'confluence',
          userLoginState: Boolean(user),
        }),
      });
      return res.json({ status: response.ok ? 'sent' : 'refused' });
    } catch (e) {
      console.error({ err: e.message, eventName }, 'analytics event failed');
      return res.status(502).json({ error: 'analytics event failed' });
    }
  });

  /**
   * A kept draft gets the dialog's code (it may have been edited under Show code) and stops
   * being a draft. Once the editor has opened it, it is no longer a draft, so the editor's
   * changes are never overwritten from the dialog.
   */
  const keepDraft = async (req, token, entry) => {
    if (!entry.documentID || !(await isDraft(req, entry.documentID))) {
      return { status: 'kept' };
    }
    const set = await setMermaidChartDiagramCode({
      baseURL: MC_BASE_URL,
      token,
      documentID: entry.documentID,
      code: entry.code,
      title: entry.title,
    });
    if (set.status === 'saved') {
      await store.del(draftKeyFor(req, entry.documentID));
    }
    return set;
  };

  // Mermaid AI writes the diagram. Body: { text, prompt, current?, documentID?, threadID? };
  // documentID and threadID come from the previous reply, so follow-ups continue its chat.
  app.post('/forge/ai/generate', requireForgeInvocation, async (req, res) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
      if (!text.trim() && !prompt.trim()) {
        return res.status(400).json({ error: 'Missing text or prompt' });
      }
      const token = await userMcToken(req);
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      const documentID = String(req.body?.documentID ?? '');
      const result = await generateWithMermaidAi({
        baseURL: MC_BASE_URL,
        token,
        text,
        prompt,
        current: typeof req.body?.current === 'string' ? req.body.current : '',
        // Only the user's own dialog drafts are chatted on; anything else starts a new draft.
        documentID: (await isDraft(req, documentID)) ? documentID : '',
        threadID: typeof req.body?.threadID === 'string' ? req.body.threadID : '',
      });
      if (result.created) {
        await store.set(draftKeyFor(req, result.documentID), 1, undefined, { ex: draftTtlSeconds });
      }
      const { created, ...reply } = result;
      if (reply.status === 'ai-credits') {
        reply.upgradeUrl = `${MC_BASE_URL}/pricing`;
      }
      return res.json(reply);
    } catch (e) {
      console.error({ err: e.message }, 'ai generate failed');
      return res.status(500).json({ error: 'ai generate failed' });
    }
  });

  // Mermaid AI fixes code Mermaid could not parse. Body: { code, error, documentID? }.
  app.post('/forge/ai/repair', requireForgeInvocation, async (req, res) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      if (!code.trim()) {
        return res.status(400).json({ error: 'Missing code' });
      }
      const token = await userMcToken(req);
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      return res.json(
        await repairWithMermaidAi({
          baseURL: MC_BASE_URL,
          token,
          code,
          error: req.body?.error,
          documentID: req.body?.documentID,
        }),
      );
    } catch (e) {
      console.error({ err: e.message }, 'ai repair failed');
      return res.status(500).json({ error: 'ai repair failed' });
    }
  });

  // The dialog was closed without keeping its diagram: delete the draft. Body: { documentID }.
  app.post('/forge/ai/discard', requireForgeInvocation, async (req, res) => {
    try {
      const documentID = String(req.body?.documentID ?? '');
      if (!(await isDraft(req, documentID))) {
        return res.json({ status: 'kept' });
      }
      const token = await userMcToken(req);
      if (token) {
        await deleteMermaidChartDiagram({ baseURL: MC_BASE_URL, token, documentID });
      }
      await store.del(draftKeyFor(req, documentID));
      return res.json({ status: 'discarded' });
    } catch (e) {
      console.error({ err: e.message }, 'ai discard failed');
      return res.status(500).json({ error: 'ai discard failed' });
    }
  });

  // Save for this page. Body: { pageId, code, title, previewSvg?, documentID? }.
  app.post('/forge/ai/saved', requireForgeInvocation, async (req, res) => {
    try {
      const pageId = String(req.body?.pageId ?? '');
      const entry = savedEntryFromBody(req.body);
      if (!isPageId(pageId) || !entry) {
        return res.status(400).json({ error: 'Missing page or diagram' });
      }
      if (entry.documentID && (await isDraft(req, entry.documentID))) {
        const token = await userMcToken(req);
        const kept = token ? await keepDraft(req, token, entry) : { status: 'signed-out' };
        if (kept.status === 'signed-out') {
          return res.json({ status: 'signed-out' });
        }
        if (kept.status !== 'saved') {
          // The draft can't take the code: save the code alone; /mermaid creates a diagram from it.
          delete entry.documentID;
        }
      }
      await store.set(keyFor(req, pageId), entry, undefined, { ex: savedTtlSeconds });
      return res.json({ status: 'saved' });
    } catch (e) {
      console.error({ err: e.message }, 'ai save failed');
      return res.status(500).json({ error: 'ai save failed' });
    }
  });

  /**
   * Save for this page: puts the diagram into the published page, just below the selected text.
   * Body: { pageId, contentType?, selectedText?, code, title, svg, previewSvg?, documentID? }; `svg` is
   * `code` drawn by the dialog as Sync draws it (the server renders nothing).
   * When the page can't take it (no edit permission, a blog post, an untitled page), the diagram
   * is saved for /mermaid on the page instead, as before: { status, savedInstead: true }.
   */
  app.post('/forge/ai/insert', requireForgeInvocation, async (req, res) => {
    try {
      const { apiBaseUrl, userToken, payload } = req.forge;
      const pageId = String(req.body?.pageId ?? '');
      const entry = savedEntryFromBody(req.body);
      if (!isPageId(pageId) || !entry) {
        return res.status(400).json({ error: 'Missing page or diagram' });
      }
      const token = await userMcToken(req);
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      if (entry.documentID && (await isDraft(req, entry.documentID))) {
        const kept = await keepDraft(req, token, entry);
        if (kept.status !== 'saved') {
          // The draft can't take the code: a new diagram is made from the code below.
          delete entry.documentID;
        }
      }
      const saveInstead = async (status) => {
        await store.set(keyFor(req, pageId), entry, undefined, { ex: savedTtlSeconds });
        return res.json({ status, savedInstead: true });
      };
      // Blog posts need their own scopes (a major version); they keep the /mermaid route.
      if (req.body?.contentType && req.body.contentType !== 'page') {
        return saveInstead('not-a-page');
      }
      // A live doc, or a page open in the editor: the editor keeps its own draft, so a new
      // version saved through the API isn't shown there and its next save can overwrite it.
      // Forge has no way to insert into an open editor, so /mermaid is the route there.
      const editing = isBeingEdited(req.body);
      console.info(
        { subtype: req.body?.contentSubtype ?? null, location: req.body?.location ?? null, editing },
        'ai insert: where the selection was made',
      );
      if (editing) {
        return saveInstead('editing');
      }

      // The dialog draws the diagram as Sync does; the page keeps that picture. Without one (it
      // couldn't draw it) /mermaid still adds it, as the editor draws it there.
      const svg = req.body?.svg;
      if (!isSvgMarkup(svg)) {
        return saveInstead('render-error');
      }
      const prepared = await prepareSavedDiagram({ entry, baseURL: MC_BASE_URL, token });
      if (prepared.status !== 'ready') {
        return res.json({ status: prepared.status });
      }
      const { diagram } = prepared;
      entry.documentID = diagram.documentID;
      const config = aiDiagramConfig({ diagram, svg, drawnCode: entry.code, ownerAccountId: req.forge.accountId });
      if (!config) {
        return saveInstead('too-large');
      }
      const node = forgeMacroNode({
        appId: payload?.app?.id,
        environmentId: payload?.app?.environment?.id,
        environmentType: payload?.app?.environment?.type,
        config,
      });
      const selectedText = typeof req.body?.selectedText === 'string' ? req.body.selectedText : '';
      const result = await editPageAdf({
        apiBaseUrl,
        userToken,
        pageId,
        message: 'Added a Mermaid diagram made with Mermaid AI',
        // Checked on the page itself too: the dialog's URL doesn't always show the editor.
        refuseWhileEditing: true,
        edit: (adf) => {
          insertNodeAfterText(adf, node, selectedText);
          return 'changed';
        },
      });
      if (result !== 'saved') {
        return saveInstead(result);
      }
      await markInsertedInConfluence({ baseURL: MC_BASE_URL, token, documentID: diagram.documentID });
      // Inserted: an earlier "Open in editor" save of the same diagram is no longer needed.
      const pending = await store.get(keyFor(req, pageId));
      if (pending?.documentID === diagram.documentID) {
        await store.del(keyFor(req, pageId));
      }
      return res.json({ status: 'inserted', documentID: diagram.documentID });
    } catch (e) {
      console.error({ err: e.message }, 'ai insert failed');
      return res.status(500).json({ error: 'ai insert failed' });
    }
  });

  // What /mermaid offers first on this page, if anything.
  app.get('/forge/ai/saved', requireForgeInvocation, async (req, res) => {
    try {
      const pageId = String(req.query.pageId ?? '');
      if (!isPageId(pageId)) {
        return res.json({ saved: null });
      }
      const entry = await store.get(keyFor(req, pageId));
      return res.json({
        saved: entry ? { title: entry.title, savedAt: entry.savedAt, previewSvg: entry.previewSvg || '' } : null,
      });
    } catch (e) {
      console.error({ err: e.message }, 'ai saved lookup failed');
      return res.json({ saved: null });
    }
  });

  // Picked from /mermaid: returns the diagram as macro config and clears the saved entry.
  app.post('/forge/ai/saved/use', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      const pageId = String(req.query.pageId ?? '');
      const key = keyFor(req, pageId);
      const entry = isPageId(pageId) ? await store.get(key) : null;
      if (!entry) {
        return res.json({ status: 'none' });
      }
      const token = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      const result = await prepareSavedDiagram({ entry, baseURL: MC_BASE_URL, token });
      if (result.status === 'ready') {
        await store.del(key);
        await markInsertedInConfluence({ baseURL: MC_BASE_URL, token, documentID: result.diagram.documentID });
      }
      return res.json(result);
    } catch (e) {
      console.error({ err: e.message }, 'ai saved use failed');
      return res.status(500).json({ error: 'ai saved use failed' });
    }
  });

  // Open in editor: creates the diagram in Mermaid Chart and saves it for this page, so edits
  // made in the editor are what /mermaid inserts later. Body: { pageId, code, title, previewSvg? }.
  app.post('/forge/ai/open-in-editor', requireForgeInvocation, async (req, res) => {
    try {
      const pageId = String(req.body?.pageId ?? '');
      const entry = savedEntryFromBody(req.body);
      if (!isPageId(pageId) || !entry) {
        return res.status(400).json({ error: 'Missing page or diagram' });
      }
      const token = await userMcToken(req);
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      // The Mermaid AI draft becomes the diagram; without one (or if it can't take the code),
      // a new diagram is created from the code.
      let created = null;
      if (entry.documentID && (await isDraft(req, entry.documentID))) {
        const kept = await keepDraft(req, token, entry);
        if (kept.status === 'saved') {
          created = {
            status: 'created',
            documentID: entry.documentID,
            projectID: kept.document.projectID,
            major: kept.document.major ?? 0,
            minor: kept.document.minor ?? 1,
          };
        }
      } else if (entry.documentID) {
        // Opened before: open the same diagram again, with the edits made there since.
        const reopened = await fetch(`${MC_BASE_URL}/rest-api/documents/${encodeURIComponent(entry.documentID)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        });
        if (reopened.ok) {
          const document = await reopened.json();
          created = {
            status: 'created',
            documentID: entry.documentID,
            projectID: document.projectID,
            major: document.major ?? 0,
            minor: document.minor ?? 1,
          };
        }
      }
      if (!created) {
        created = await createMermaidChartDiagram({
          baseURL: MC_BASE_URL,
          token,
          code: entry.code,
          title: entry.title,
        });
      }
      if (created.status !== 'created') {
        return res.json({ status: created.status });
      }
      await store.set(keyFor(req, pageId), { ...entry, documentID: created.documentID }, undefined, {
        ex: savedTtlSeconds,
      });
      const editUrl = mermaidChartEditUrl(MC_BASE_URL, created);
      return res.json({
        status: 'created',
        documentID: created.documentID,
        projectID: created.projectID,
        major: created.major,
        minor: created.minor,
        editUrl,
        // For the editor inside the dialog (like /mermaid): pluginSource=confluence gives it the
        // Save and Cancel that message the dialog.
        editPath: `${editUrl.slice(MC_BASE_URL.length)}?pluginSource=confluence`,
      });
    } catch (e) {
      console.error({ err: e.message }, 'ai open in editor failed');
      return res.status(500).json({ error: 'ai open in editor failed' });
    }
  });

  app.post('/forge/logout', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      // Signing out here must work even when Mermaid Chart can't be reached; the editor then
      // tells the user to delete the token there.
      let revoked = true;
      try {
        const token = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
        if (token) {
          await mermaidAPI.revokeToken(token);
        }
      } catch (e) {
        revoked = false;
        console.error({ err: e.message }, 'logout: deleting the token in Mermaid Chart failed');
      }
      await saveForgeUserToken({
        apiBaseUrl,
        accountId,
        userToken,
        token: '',
      });
      return res.json({ ok: true, revoked });
    } catch (e) {
      console.error({ err: e.message }, 'logout failed');
      return res.status(500).json({ error: 'logout failed' });
    }
  });
}
