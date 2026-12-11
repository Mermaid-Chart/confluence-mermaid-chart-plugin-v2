import { encodeDiagram, saveDiagramToPage, saveSettingsToPage } from '../utils/confluencePage.js';
import { fetchLatestDiagram } from '../utils/diagramSync.js';
import { requireForgeInvocation } from '../utils/forgeAuth.js';
import { fetchForgeUserToken, saveForgeUserToken } from '../utils/forgeUserProps.js';

const MC_BASE_URL = process.env.MC_BASE_URL || 'https://test.mermaidchart.com';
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

  // Sync on the diagram (the button, and once on page load with `auto=1`): fetches the diagram as it
  // is now in Mermaid Chart with the signed-in user's token. `since` is Mermaid Chart's last-saved
  // time stored on the page: when it still matches, nothing is fetched or saved ('unchanged').
  // Published page: saves it into the page, so it stays after a reload. Page editor (`draft=1`):
  // only returns it, and the viewer writes it into the draft.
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
      if (latest.status !== 'synced') {
        return res.json(latest);
      }
      if (req.query.draft === '1') {
        const diagramCode = encodeDiagram(latest.svg, latest.code);
        return res.json(
          diagramCode
            ? { status: 'synced', code: latest.code, mcUpdatedAt: latest.mcUpdatedAt, diagramCode }
            : { status: 'too-large' },
        );
      }
      // The time written into the macro's updatedAt: the page shows it as "Updated …" straight away.
      const updatedAt = Date.now();
      const saved = await saveDiagramToPage({
        apiBaseUrl,
        userToken,
        pageId: String(req.query.pageId ?? ''),
        documentID,
        code: latest.code,
        svg: latest.svg,
        mcUpdatedAt: latest.mcUpdatedAt,
        auto: req.query.auto === '1',
        now: () => updatedAt,
      });
      if (saved === 'saved') {
        return res.json({ ...latest, updatedAt: String(updatedAt) });
      }
      // The reader can open the diagram but not edit the page: show the latest without saving it.
      if (saved === 'no-page-access') {
        return res.json({ ...latest, unsaved: true });
      }
      // 'unchanged' lets the button say the diagram is already up to date.
      return res.json({ status: saved });
    } catch (e) {
      console.error({ err: e.message }, 'sync failed');
      return res.status(500).json({ error: 'sync failed', details: e.message });
    }
  });

  // The Settings panel on a published page: saves size, caption and auto-sync into this macro with
  // the reader's Confluence token (no Mermaid Chart sign-in needed). In the page editor the viewer
  // writes them into the draft itself.
  app.post('/forge/settings', requireForgeInvocation, async (req, res) => {
    try {
      const { apiBaseUrl, userToken } = req.forge;
      const { size, caption = '', autoSync } = req.query;
      if (!SETTINGS_SIZES.has(size) || typeof caption !== 'string' || caption.length > 500 || !['true', 'false'].includes(autoSync)) {
        return res.status(400).json({ error: 'invalid settings' });
      }
      const saved = await saveSettingsToPage({
        apiBaseUrl,
        userToken,
        pageId: String(req.query.pageId ?? ''),
        localId: String(req.query.localId ?? ''),
        documentID: String(req.query.documentID ?? ''),
        settings: { size, caption, autoSync: autoSync === 'true' },
      });
      return res.json({ status: saved });
    } catch (e) {
      console.error({ err: e.message }, 'saving diagram settings failed');
      return res.status(500).json({ error: 'saving settings failed', details: e.message });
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
