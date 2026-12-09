# Mermaid Chart for Confluence

Forge app for Confluence. It is the same Marketplace app as the old Connect app, not a second app: `app.connect.key` in `manifest.yml` keeps the Connect key so existing installs and saved diagrams carry over.

## How it works

| Part | Where it runs | What it does |
|---|---|---|
| Viewer (`src/forge/viewer`) | Forge Custom UI, hosted by Atlassian | Renders the saved diagram image from the macro config. On the page the diagram zooms and pans in its own box (`inlineView.js`, `panZoom.js`; no pop-up needed): a bar over the top shows on hover with zoom, Fit, full screen, Sync, Share (copy link), Edit and "Updated …" from the macro's `updatedAt`, with Theme and Download (PNG/SVG) on the left, and a "Mermaid" badge with the logo at the bottom left (on the box, not the zoomed diagram, so it never moves or scales). While zoomed in, a minimap at the bottom right (`minimap.js`; also in the full-screen pop-up) shows the whole diagram with a frame around the part on screen; a click or drag on it moves the view. Edit opens the Mermaid editor inside Confluence, never the web app: the editor resource in a full-screen modal (`shared/js/editorModal.js`; Confluence has no supported way for an app to open the macro's own config dialog). When it saves, in the page editor the viewer writes the new config into this macro with `getMacroContent`/`updateMacro` from `@forge/confluence-bridge` (edit mode only); on the published page it runs Sync to write the diagram into the page. Edit is offered to the same people as Sync (signed in, on a published page) and in the page editor. Ctrl/⌘ + scroll or pinch zooms, drag pans, a click opens the full-screen pop-up; a plain scroll keeps scrolling Confluence. In the page editor only the buttons work, so a click still selects the macro. The box keeps the diagram's fitted height (at least 240px) and the menus scroll inside it, because nothing can be drawn outside the macro's frame. Theme (the same 12 themes as the VS Code extension) re-draws the diagram from `mcSourceCode` with `@mermaid-chart/mermaid`, loaded only when a theme is needed. Export, Share and Theme call no server. A picked theme shows on that diagram only and, for people who can edit the page, is saved (after a short pause on the page, or when the pop-up closes) in the page content property `mermaid-chart-diagram-themes` keyed by the macro's localId (also works in the page editor; no page version). Mermaid Chart stays the source of truth: each saved theme is tied to the diagram's `updatedAt`, so after a Sync or a save from the editor the page shows Mermaid Chart's own look again. |
| Editor (`src/forge/editor`) | Forge Custom UI, hosted by Atlassian | Signs the user in to Mermaid Chart, then shows the Mermaid Chart editor in an iframe and saves the result into the macro config. Opened from a published page's Edit (a modal, mode `mermaid-edit-from-page`) it reads the config from the modal context and closes with `{ saved: true, config }` instead of `view.submit`; Cancel closes it. |
| Remote server (`api/index.js`) | Vercel, `https://confluence.mermaidchart.com` | Mermaid Chart sign-in, token storage, and `public/js/plugin.js`. |

Editing a diagram:

```
Confluence page
 └─ Forge editor (Custom UI, *.cdn.prod.atlassian-dev.net)
     ├─ invokeRemote GET /forge/editor-init      → remote returns MC_BASE_URL + user or a sign-in URL
     ├─ router.open(sign-in URL)                 → Mermaid Chart OAuth → GET /callback on the remote
     ├─ invokeRemote GET /forge/check_token      → polled every 500ms until the token is stored (404 until then)
     └─ <iframe> ${MC_BASE_URL}/oauth/frame/?token=…&redirect=…  → Mermaid Chart editor
            └─ plugin.js postMessage save/cancel/logout → view.submit({ config }) / view.close()
```

- The UI calls the macro's resolver function (`src/index.js`), which forwards to the `connect` remote with `invokeRemote` from `@forge/api`. A call from the browser would carry the macro config (with the diagram image) in its token header, which Vercel refuses as too large (494). Forge signs every call with a Forge Invocation Token (FIT) and, because `remotes[connect].auth.appUserToken` is enabled, adds the user's token in `x-forge-oauth-user`.
- `utils/forgeAuth.js` verifies the FIT against Atlassian's JWKS (audience = the app id) on every `/forge/*` route.
- The Mermaid Chart token is stored per user in a Confluence user property (`utils/forgeUserProps.js`), using the app user token. Redis only holds the short-lived sign-in state; it does not store diagrams.
- Diagrams are saved in the macro config (`diagramCode` holds the image, `mcSourceCode` the Mermaid source). Older Connect saves are still read from `diagramImage` or the legacy body (`__bodyContent`).

Remote routes:

| Route | Purpose |
|---|---|
| `GET /forge/editor-init` | Returns `MC_BASE_URL`, the stored Mermaid Chart user and token, or a new sign-in URL + state. |
| `GET /forge/check_token?state=` | Returns the token once sign-in has finished and saves it to the user property; 404 until then. |
| `POST /forge/logout` | Clears the stored token. |
| `GET /callback` | OAuth redirect target for Mermaid Chart sign-in. |

## What deploys where

| Change | Deploy |
|---|---|
| Viewer, editor, `manifest.yml` | `npm run build:forge`, then `forge deploy`. The viewer's Share link is built from `MC_BASE_URL` **at build time** (default `https://test.mermaidchart.com`): build with it set for staging or production. |
| Remote server (`api/`, `routes/`, `utils/`, `public/`) | Vercel |

Do not deploy to staging or production until the app has been installed and checked on the Forge **development** environment.

## Forge app

```bash
npm install
npm run build:forge          # builds static/viewer and static/editor, then forge lint
forge login
forge deploy -e development
forge install -e development -p confluence -s <site>.atlassian.net
```

After a manifest change that adds permissions or egress, deploy and upgrade the existing install:

```bash
forge deploy -e development
forge install --upgrade -e development -p confluence -s <site>.atlassian.net
```

Production: `forge deploy -e production`. A site admin approves new permissions on the next upgrade.

## Remote server

Environment variables (Vercel, or `.env` locally; see `.env.example`):

| Variable | Meaning |
|---|---|
| `MC_BASE_URL` | Mermaid Chart site the editor iframes. Defaults to `https://test.mermaidchart.com`; set the production URL in Vercel. Its host must be in `manifest.yml` `permissions.external.frames`. |
| `LOCAL_BASE_URL` | Public URL of this server. Mermaid Chart redirects to `${LOCAL_BASE_URL}/callback`, which must be registered for the Confluence client in Mermaid Chart. |
| `MC_CLIENT_ID` | Mermaid Chart OAuth client id. |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or `DB_URL` / `DB_TOKEN`) | Redis for the sign-in state. |

Mermaid Chart (collab) must allow the Forge Custom UI host in its CSP `frame-ancestors` (`https://*.cdn.prod.atlassian-dev.net`), otherwise the editor iframe shows "refused to connect".

## Local development

1. Copy `.env.example` to `.env` and `credentials.json.sample` to `credentials.json` (ngrok authtoken + reserved domain). Both files are gitignored.
2. `npm start` runs the server on `PORT` and, in development, opens an ngrok tunnel to it from `credentials.json`.
3. Use your own Forge app for local testing. Locally, and never committed, point `manifest.yml` at it: your `app.id`, the ngrok domain as `remotes[connect].baseUrl`, and your local Mermaid Chart host in `permissions.external.frames`. Set the same app id as `APP_ID` in `utils/forgeAuth.js`, and set `LOCAL_BASE_URL` in `.env` to the ngrok domain.
4. `npm run build:forge`, `forge deploy -e development`, then install or upgrade on your test site.

Troubleshooting:

| Symptom | Cause |
|---|---|
| HTTP 431 in the editor, no line in the server log | The FIT header is larger than Node's limit. `scripts/server.js` raises `maxHeaderSize`; make sure only one server holds the port. |
| "Invalid response from remote – remote network error" | `permissions.external.fetch.backend` is missing `- remote: connect`, or the server/tunnel is down. |
| "This content is blocked. Contact the site owner" | The Mermaid Chart host is missing from `permissions.external.frames`. |
| "<host> refused to connect" + `frame-ancestors` console error | Mermaid Chart's CSP does not allow `*.cdn.prod.atlassian-dev.net`. |
| Sign-in button does nothing | Custom UI is sandboxed without popups; sign-in must use `router.open`. |
| `/forge/check_token` 404 repeatedly | Expected until sign-in finishes. |

## Mermaid Chart editor bridge

The Mermaid Chart page inside the editor iframe loads:

```html
<script src="https://confluence.mermaidchart.com/js/plugin.js"></script>
```

Then it calls `window.CP.saveData(...)`, `window.CP.cancel()`, or `window.CP.invalidateToken()`. `window.CP.getData()` returns the current diagram. The editor only accepts these messages from its own iframe. A sample page is in `example/index.html`.
