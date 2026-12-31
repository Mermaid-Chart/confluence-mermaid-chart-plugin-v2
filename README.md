# Mermaid Chart for Confluence

Forge app for Confluence. It is the same Marketplace app as the old Connect app, not a second app: `app.connect.key` in `manifest.yml` keeps the Connect key so existing installs and saved diagrams carry over.

## How it works

| Part | Where it runs | What it does |
|---|---|---|
| Viewer (`src/forge/viewer`) | Forge Custom UI, hosted by Atlassian | Renders the saved diagram image from the macro config. On the page the diagram zooms and pans in its own box (`inlineView.js`, `panZoom.js`; no pop-up needed): a bar over the top shows on hover with zoom, Fit, full screen, Sync, Share (copy link), Edit and "Updated …" from the macro's `updatedAt`, with Theme and Download (PNG/SVG) on the left, and a "Mermaid" badge with the logo at the bottom left (on the box, not the zoomed diagram, so it never moves or scales). While zoomed in, a minimap at the bottom right (`minimap.js`; also in the full-screen pop-up) shows the whole diagram with a frame around the part on screen; a click or drag on it moves the view. Edit opens the Mermaid editor inside Confluence, never the web app: the editor resource in a full-screen modal (`shared/js/editorModal.js`; Confluence has no supported way for an app to open the macro's own config dialog). When it saves, in the page editor the viewer writes the new config into this macro with `getMacroContent`/`updateMacro` from `@forge/confluence-bridge` (edit mode only); on the published page it runs Sync to write the diagram into the page. Sync and the editor's Save draw the diagram in the plugin from its code (`renderDiagram` in `theme.js`), as Mermaid Chart's editor draws it: the diagram's own theme, else the user's editor theme, else its type's default, with nodes moved by hand at their saved places (theme and positions come from `/forge/sync`). Only a diagram Mermaid Chart saved since the page did is drawn; the page then keeps the drawn SVG, so viewing never loads Mermaid. Code with an error is never saved: the page keeps its last working diagram and Sync says why. Edit is offered to the same people as Sync (signed in, on a published page) and in the page editor. Ctrl/⌘ + scroll or pinch zooms, drag pans, only the full-screen button opens the full-screen pop-up; a plain scroll keeps scrolling Confluence. In the page editor a click on the diagram also selects the macro (panning never cancels the mouse press, which Confluence needs to select it). The box keeps the diagram's fitted height (at least 240px) and the menus scroll inside it, because nothing can be drawn outside the macro's frame. Theme (the same 12 themes as the VS Code extension) re-draws the diagram from `mcSourceCode` with `@mermaid-chart/mermaid`, loaded only when a theme is needed. Export, Share and Theme call no server. A picked theme shows on that diagram only and, for people who can edit the page, is saved (after a short pause on the page, or when the pop-up closes) in the page content property `mermaid-chart-diagram-themes` keyed by the macro's localId (also works in the page editor; no page version). Mermaid Chart stays the source of truth: each saved theme is tied to the diagram's `updatedAt`, so after a Sync or a save from the editor the page shows Mermaid Chart's own look again. |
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
            ├─ plugin.js postMessage save/cancel/logout → view.submit({ config }) / view.close()
            └─ "Default diagram settings": postMessage autoSync → POST /forge/auto-sync (the user's global switch);
               getAutoSync → GET /forge/auto-sync, answered to the iframe as autoSyncValue (true, false or null if never set)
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
| `POST /forge/sync?documentID=&since=` | Returns what the plugin draws the diagram with: `code`, `positions`, the user's editor `theme` and `mcUpdatedAt` (Mermaid Chart's last save), or `unchanged` when `since` still matches. Saves nothing: the viewer saves the drawn SVG with `requestConfluence` (published page) or `updateMacro` (page editor). |
| `POST /forge/settings` | Saves size, caption and auto-sync into the macro on a published page. |
| `GET /forge/diagrams` | The user's Mermaid Chart diagrams across projects, newest first, for the Insert search. |
| `POST /forge/diagrams/use?documentID=` | An existing diagram as it is now, as macro config. |
| `POST /forge/ai/generate` | Mermaid AI draws or updates the diagram (chat on a draft diagram in the user's account). |
| `POST /forge/ai/repair` | Mermaid AI fixes code Mermaid could not parse. |
| `POST /forge/ai/discard` | Deletes the dialog's draft when it is closed without keeping the diagram. |
| `POST /forge/ai/insert` | Puts an AI-generated diagram into the published page below the selected text; saves it for `/mermaid` instead when the page can't take it. |
| `POST /forge/ai/saved` | Saves an AI-generated diagram for this page and user (Redis, 7 days). |
| `GET /forge/ai/saved?pageId=` | The diagram saved for this page, if any, listed first in the Insert search. |
| `POST /forge/ai/saved/use?pageId=` | Turns the saved diagram into macro config (creates it in Mermaid Chart if needed) and clears it. |
| `POST /forge/ai/open-in-editor` | Creates the diagram in Mermaid Chart, saves it for the page, returns the editor URL. |
| `POST /forge/logout` | Deletes the token in Mermaid Chart and clears the stored copy. |
| `GET /callback` | OAuth redirect target for Mermaid Chart sign-in. |

## Create a diagram from selected text (AI)

Design: Figma "living-diagrams", section 02 (screens 05, 18, 19, 20). Select text on a published page and choose **Create Mermaid diagram** (`confluence:contextMenu`, resource `src/forge/generator`).

```
Selected text ─ dialog (Custom UI, design 05)
  ├─ POST /forge/ai/generate        → Mermaid AI chat (/rest-api/openai/chat, as the SDK's diagramChat)
  │    first call creates an empty draft diagram in the user's first project (chat needs one);
  │    follow-up prompts continue the same chat thread on that draft
  ├─ mermaid.parse/render           → preview; on a parse error one POST /forge/ai/repair
  │                                    (/rest-api/openai/repair)
  ├─ × Close                        → POST /forge/ai/discard deletes the unkept draft
  ├─ Save for this page             → POST /forge/ai/insert: a new macro below the block holding the
  │                                    selection (end of page if not found), then the page reloads;
  │                                    no edit access, blog post, untitled page or too large → saved
  │                                    for /mermaid instead (Redis, per site + page + user, 7 days)
  ├─ Copy code
  └─ Open in editor                 → POST /forge/ai/open-in-editor: the draft becomes the diagram,
                                       saved for the page, opened in the Mermaid Chart editor
/mermaid → Insert Mermaid diagram (search, designs 19b/19c, src/forge/editor/search.js)
  ├─ GET /forge/diagrams + GET /forge/ai/saved → results, the saved diagram first
  ├─ Insert (or ↵)  → POST /forge/ai/saved/use or /forge/diagrams/use → macro config at Large,
  │                    captioned with the diagram title (design 20)
  ├─ Open           → the Mermaid Chart editor in the macro; its Save inserts the diagram
  └─ no diagrams    → "No diagrams yet" with Create Mermaid diagram (19c)
```

- Save for this page writes a new version of the published page (as the user, like Sync), with the macro after the top-level block that holds the selected text (`utils/pageInsert.js`). Forge can't insert at the exact selection, and blog posts would need extra scopes, so those keep the `/mermaid` route.
- The preview zooms and pans like the diagram on the page (`src/forge/viewer/panZoom.js`).
- Forge can't add a per-page entry to the slash menu or hide a macro, so the saved diagram is the first search result in **Insert Mermaid diagram**, and 19c is an empty state inside that search.
- Icons are the Figma exports in `public/design-icons/`, copied into the editor and generator bundles.
- Confluence sizes and places the menu's inline dialog itself (small, and off screen for text low on the page), so the inline dialog only opens the dialog in a centred Forge modal (660×620, or `large` if custom sizes are refused). If no modal can open, the dialog shows in the inline dialog. The modal closes only with ×, so unkept drafts are deleted.
- Mermaid AI uses the signed-in user's Mermaid Chart AI credits; the dialog asks for sign-in first, and shows an upgrade link when the credits are used up (HTTP 402). The message is built in `utils/aiPrompt.js`; the calls are in `utils/mermaidAi.js`.
- Drafts are marked in Redis (`ai-draft:*`, 1 day). Only marked drafts are chatted on, overwritten or deleted. Saving or opening a draft writes the dialog's code into it and unmarks it, so later edits in the editor are never overwritten. A draft left by closing the dialog some other way than × stays in the user's project.
- Calls from the dialog go through the Forge function to the remote, which Forge stops after 25 seconds; a slower Mermaid AI reply fails as an error.

## What deploys where

| Change | Deploy |
|---|---|
| Viewer, editor, `manifest.yml` | `npm run build:forge`, then `forge deploy`. The viewer's Share link is built from `MC_BASE_URL` **at build time** (default `https://mermaid.ai`): build with it set for staging or production. |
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
| `MC_BASE_URL` | Mermaid Chart site the editor iframes. Defaults to `https://mermaid.ai`; set the production URL in Vercel. Its host must be in `manifest.yml` `permissions.external.frames`. |
| `LOCAL_BASE_URL` | Public URL of this server. Mermaid Chart redirects to `${LOCAL_BASE_URL}/callback`, which must be registered for the Confluence client in Mermaid Chart. |
| `MC_CLIENT_ID` | Mermaid Chart OAuth client id. |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or `DB_URL` / `DB_TOKEN`) | Redis for the sign-in state. |
| `TOKEN_ENCRYPTION_KEY` | Encrypts the Mermaid Chart token in the user property (`openssl rand -base64 32`). Unset: stored as plain text, as before. Existing tokens are encrypted when the user next opens the editor. Changing or removing it signs everyone out; deployments of the same app used on the same site need the same key. |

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
