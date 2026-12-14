export const trackingParams = {
  utm_source: 'mermaid_chart_confluence_plugin',
  utm_medium: 'confluence',
  utm_campaign: 'confluence_plugin',
};

/**
 * GET /login_data: a new sign-in link, for the Login screen shown after the Mermaid Chart
 * frame asks to sign in again. The editor page only has one when no one was signed in.
 */
export function createLoginDataHandler(mermaidAPI) {
  return async (_req, res) => {
    try {
      const auth = await mermaidAPI.getAuthorizationData({ trackingParams });
      res.json({ url: auth.url, state: auth.state });
    } catch (e) {
      console.error('login_data failed', e.message);
      res.status(503).json({ error: 'login_data failed' });
    }
  };
}
