import {
  isPageId,
  prepareSavedDiagram,
  savedEntryFromBody,
  savedKey,
  savedTtlSeconds,
} from '../utils/aiSaved.js';
import { saveDiagramToPage } from '../utils/confluencePage.js';
import { listMermaidChartDiagrams, prepareExistingDiagram } from '../utils/diagramList.js';
import { fetchLatestDiagram } from '../utils/diagramSync.js';
import { requireForgeInvocation } from '../utils/forgeAuth.js';
import { fetchForgeUserToken, saveForgeUserToken } from '../utils/forgeUserProps.js';
import { createMermaidChartDiagram, mermaidChartEditUrl } from '../utils/mermaidChartDiagrams.js';

const MC_BASE_URL = process.env.MC_BASE_URL || 'https://test.mermaidchart.com';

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
        user = accessToken ? await mermaidAPI.getUser(accessToken) : null;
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
      return res.status(500).json({ error: 'editor-init failed', details: e.message });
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
        return res.status(503).json({ error: 'Failed to save token', details: e.message });
      }
    } catch (e) {
      console.error({ err: e.message }, 'check_token failed');
      return res.status(500).json({ error: 'check_token failed', details: e.message });
    }
  });

  // Sync button on the diagram: fetches the diagram as it is now in Mermaid Chart with the
  // signed-in user's token and saves it into the published page, so it stays after a reload.
  app.post('/forge/sync', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      const token = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      const documentID = String(req.query.documentID ?? '');
      const latest = await fetchLatestDiagram({ baseURL: MC_BASE_URL, token, documentID });
      if (latest.status !== 'synced') {
        return res.json(latest);
      }
      const saved = await saveDiagramToPage({
        apiBaseUrl,
        userToken,
        pageId: String(req.query.pageId ?? ''),
        documentID,
        code: latest.code,
        svg: latest.svg,
      });
      // 'unchanged' lets the button say the diagram is already up to date.
      return res.json(saved === 'saved' ? latest : { status: saved });
    } catch (e) {
      console.error({ err: e.message }, 'sync failed');
      return res.status(500).json({ error: 'sync failed', details: e.message });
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
      return res.status(500).json({ error: 'listing diagrams failed', details: e.message });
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
      return res.json(await prepareExistingDiagram({ baseURL: MC_BASE_URL, token, documentID }));
    } catch (e) {
      console.error({ err: e.message }, 'using diagram failed');
      return res.status(500).json({ error: 'using diagram failed', details: e.message });
    }
  });

  // AI diagrams from selected page text. The dialog saves the diagram for the page instead of
  // inserting it (Forge apps can't insert at a selection); /mermaid on that page then offers it.
  const store = mermaidAPI.store;
  const keyFor = (req, pageId) =>
    savedKey({
      installation: req.forge.payload?.app?.installationId || req.forge.payload?.context?.cloudId || 'site',
      pageId,
      accountId: req.forge.accountId,
    });

  // Save for this page. Body: { pageId, code, title, previewSvg?, documentID? }.
  app.post('/forge/ai/saved', requireForgeInvocation, async (req, res) => {
    try {
      const pageId = String(req.body?.pageId ?? '');
      const entry = savedEntryFromBody(req.body);
      if (!isPageId(pageId) || !entry) {
        return res.status(400).json({ error: 'Missing page or diagram' });
      }
      await store.set(keyFor(req, pageId), entry, undefined, { ex: savedTtlSeconds });
      return res.json({ status: 'saved' });
    } catch (e) {
      console.error({ err: e.message }, 'ai save failed');
      return res.status(500).json({ error: 'ai save failed', details: e.message });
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
      }
      return res.json(result);
    } catch (e) {
      console.error({ err: e.message }, 'ai saved use failed');
      return res.status(500).json({ error: 'ai saved use failed', details: e.message });
    }
  });

  // Open in editor: creates the diagram in Mermaid Chart and saves it for this page, so edits
  // made in the editor are what /mermaid inserts later. Body: { pageId, code, title, previewSvg? }.
  app.post('/forge/ai/open-in-editor', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      const pageId = String(req.body?.pageId ?? '');
      const entry = savedEntryFromBody(req.body);
      if (!isPageId(pageId) || !entry) {
        return res.status(400).json({ error: 'Missing page or diagram' });
      }
      const token = await fetchForgeUserToken({ apiBaseUrl, accountId, userToken });
      if (!token) {
        return res.json({ status: 'signed-out' });
      }
      const created = await createMermaidChartDiagram({
        baseURL: MC_BASE_URL,
        token,
        code: entry.code,
        title: entry.title,
      });
      if (created.status !== 'created') {
        return res.json({ status: created.status });
      }
      await store.set(keyFor(req, pageId), { ...entry, documentID: created.documentID }, undefined, {
        ex: savedTtlSeconds,
      });
      return res.json({
        status: 'created',
        documentID: created.documentID,
        editUrl: mermaidChartEditUrl(MC_BASE_URL, created),
      });
    } catch (e) {
      console.error({ err: e.message }, 'ai open in editor failed');
      return res.status(500).json({ error: 'ai open in editor failed', details: e.message });
    }
  });

  app.post('/forge/logout', requireForgeInvocation, async (req, res) => {
    try {
      const { accountId, apiBaseUrl, userToken } = req.forge;
      await saveForgeUserToken({
        apiBaseUrl,
        accountId,
        userToken,
        token: '',
      });
      return res.json({ ok: true });
    } catch (e) {
      console.error({ err: e.message }, 'logout failed');
      return res.status(500).json({ error: 'logout failed', details: e.message });
    }
  });
}
