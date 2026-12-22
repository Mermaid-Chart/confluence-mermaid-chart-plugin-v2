/**
 * "Create Mermaid diagram" dialog (design 05), opened from the menu on text selected in a
 * published page. Mermaid AI drafts a diagram from the selection straight away (as a draft
 * diagram in the user's Mermaid Chart account); the prompt box (with the selection attached as
 * context) continues the same Mermaid AI chat. "Save for this page" puts it into the published
 * page just below the selected text; when the page can't take it, it is kept for the /mermaid
 * command on this page instead (design 18–20). The preview zooms and pans like the diagram on
 * the page (../viewer/panZoom.js).
 */
import { h, render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import htm from 'htm';
import { Modal, router, showFlag, view } from '@forge/bridge';
import mermaid from 'mermaid';
import DOMPurify from '../../../shared/vendor/dompurify/purify.es.mjs';
import { installSvgSanitizer } from '../../../shared/js/imageUtils.js';
import { diagramTypeLabel } from '../../../utils/aiPrompt.js';
import { sanitizeSvgRoot } from '../../../shared/js/imageUtils.js';
import { drawingInfo, remoteInvoke } from '../editor/remote.js';
import analytics from '../editor/analytics.js';
import { renderDiagram } from '../viewer/theme.js';
import { buildFrameUrl } from '../../../utils/frameUrl.js';
import { signIn } from '../viewer/sync.js';
import { STEP, bindPointerAndWheel, bindZoomKeys, createZoomController } from '../viewer/panZoom.js';
import '../../../shared/css/general.css';
import './generator.css';

installSvgSanitizer(DOMPurify);
// Plain SVG text labels: HTML labels (<br>, <div> in foreignObject) are not valid XML, and the
// preview and the saved thumbnail are parsed as XML by the shared SVG sanitizer.
mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  theme: 'default',
  htmlLabels: false,
  flowchart: { htmlLabels: false },
  // Compact nodes like design 05's preview.
  themeVariables: { fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif', fontSize: '12px' },
});

const html = htm.bind(h);

/** Why the diagram went to /mermaid instead of into the page, by /forge/ai/insert's status. */
const SAVED_INSTEAD_MESSAGES = {
  'no-page-access': "You can't edit this page. Type /mermaid on this page to add the diagram later.",
  'untitled-page': 'This page has no title. Type /mermaid on this page to add the diagram.',
  'not-a-page': 'Diagrams are added to blog posts with /mermaid.',
  editing:
    "Apps can't add diagrams to a page while it's being edited. Type /mermaid to open the editor, then select the diagram you created with AI and insert it.",
  'too-large': 'The diagram is too large to add here directly. Type /mermaid on this page to add it.',
};

const OPEN_MESSAGES = {
  'no-project': 'Your Mermaid Chart account has no project to save the diagram in.',
  'limit-reached': 'Your Mermaid Chart plan has reached its diagram limit.',
};

/** Why Mermaid AI gave no diagram, by the status /forge/ai/generate answered. */
const GENERATE_MESSAGES = {
  'signed-out': 'Sign in to Mermaid Chart to draw diagrams with Mermaid AI.',
  'ai-credits': "You've used all your Mermaid AI credits. Upgrade your Mermaid Chart plan to get more.",
  'no-diagram': 'Mermaid AI answered without a diagram. Add more detail below and try again.',
  ...OPEN_MESSAGES,
};

// For analytics: this dialog is "Create Mermaid diagram" on text selected on the published page.
const AI_COMMAND = { command: 'createMermaidDiagramFromSelectionWithAI', source: 'publishedPage' };

class GenerateError extends Error {
  constructor(status, upgradeUrl) {
    super(GENERATE_MESSAGES[status] ?? 'Mermaid AI could not draw a diagram right now.');
    this.status = status;
    this.upgradeUrl = upgradeUrl;
  }
}

let renderCount = 0;

/** Parses and draws `code`; resolves to { svg } or { error }. */
async function renderMermaid(code) {
  try {
    await mermaid.parse(code);
    renderCount += 1;
    const { svg } = await mermaid.render(`ai-preview-${renderCount}`, code);
    return { svg };
  } catch (e) {
    return { error: e?.message || String(e) };
  }
}

const countWords = (text) => (String(text).trim().match(/\S+/g) || []).length;

/** Copies text; Custom UI frames may block the Clipboard API, so fall back to execCommand. */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

/** Icons exported from the design (design-icons/*.svg), centred in a box of `box` px. */
const Icon = ({ name, box = 20, cls = '' }) =>
  html`<span class=${`gen-ic ${cls}`} style=${`width:${box}px;height:${box}px`} aria-hidden="true">
    <img src=${`./design-icons/${name}.svg`} alt="" />
  </span>`;

/**
 * The menu's inline dialog is sized and placed by Confluence: small, and off screen when the
 * selection is low on the page. So the menu item opens the dialog in a centred Forge modal
 * (design 05's size); the inline dialog only launches it, and shows the dialog itself if the
 * modal can't open.
 */
const MODAL_SIZES = [{ width: '660px', height: '620px' }, 'large'];

/** What the dialog needs from the menu click: the selection, the page and where it is open. */
const selectionContext = (ctx) => {
  const source = ctx?.extension?.modal || ctx?.extension || {};
  return {
    selectedText: source.selectedText || '',
    content: source.content || null,
    location: source.location || '',
  };
};

async function openInModal(context) {
  for (const size of MODAL_SIZES) {
    try {
      await new Modal({
        size,
        context,
        // Close only with the dialog's ×, which also deletes an unkept Mermaid AI draft.
        closeOnEscape: false,
        closeOnOverlayClick: false,
        // The modal is closed: close the launcher behind it too.
        onClose: () => view.close(),
      }).open();
      return true;
    } catch (e) {
      console.error({ err: e.message, size }, 'opening the dialog in a modal failed');
    }
  }
  return false;
}

/** Mermaid source rather than an image (the editor may send either as diagramCode). */
const looksLikeMermaid = (value) =>
  typeof value === 'string' && value.trim() !== '' && !/^(data:|<svg|<\?xml|[A-Za-z0-9+/=]{200,}$)/.test(value.trim());

/**
 * The Mermaid Chart editor in the full-screen modal. Its Save, Cancel and Back (from
 * pluginSource=confluence) post a message here; any of them closes the modal, and the dialog
 * reopens with the diagram as Mermaid Chart now has it.
 */
function EditorFrame({ url, document: doc }) {
  const frameRef = useRef();
  useEffect(() => {
    const onMessage = (event) => {
      // Only the editor frame opened here may close it.
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) {
        return;
      }
      const data = event.data;
      if (!data || typeof data !== 'object') {
        return;
      }
      const back = data.type === 'mermaid-chart-confluence-back' && data.action === 'navigateBack';
      if (data.action === 'save') {
        // The saved diagram's code and title travel back, so the dialog draws it at once.
        const saved = data.data || {};
        const code =
          (typeof saved.mcSourceCode === 'string' && saved.mcSourceCode.trim()) ||
          (looksLikeMermaid(saved.diagramCode) ? saved.diagramCode.trim() : '');
        view.close({ action: 'save', code, title: typeof saved.caption === 'string' ? saved.caption : '' });
      } else if (back || data.action === 'cancel' || data.action === 'logout') {
        view.close({ action: 'cancel' });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return html`<iframe ref=${frameRef} class="gen-editor-frame" src=${url} name=${JSON.stringify({ document: doc })} />`;
}

const zoomIcon = (paths) =>
  html`<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" dangerouslySetInnerHTML=${{ __html: paths }} />`;

/**
 * The preview with zoom and pan, like the diagram on the page: − / % / + (the % fits it again),
 * wheel or pinch to zoom, drag to pan, and + / - / 0 / arrow keys once it has focus. A new
 * diagram (a regenerated one, or code edits) is fitted again.
 */
function ZoomPreview({ svgMarkup }) {
  const viewportRef = useRef();
  const stageRef = useRef();
  const readoutRef = useRef();
  const zoomRef = useRef(null);
  const [fitted, setFitted] = useState(true);

  // Input is bound once; it reaches the controller of the diagram shown now.
  useEffect(() => {
    const viewport = viewportRef.current;
    const current = {
      zoomBy: (...args) => zoomRef.current?.zoomBy(...args),
      panBy: (...args) => zoomRef.current?.panBy(...args),
      reset: () => zoomRef.current?.reset(),
      isFitted: () => zoomRef.current?.isFitted() ?? true,
    };
    // No page scrolls behind the modal, so a plain wheel zooms.
    bindPointerAndWheel(viewport, current);
    bindZoomKeys(viewport, current);
    // Show code splits the canvas: keep a fitted diagram fitted.
    const observer = new ResizeObserver(() => zoomRef.current?.onResize());
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    stage.replaceChildren();
    const doc = new DOMParser().parseFromString(svgMarkup || '', 'image/svg+xml');
    const root = doc.querySelector('parsererror') ? null : doc.documentElement;
    const safe = root && String(root.localName).toLowerCase() === 'svg' ? sanitizeSvgRoot(root) : null;
    if (!safe) {
      zoomRef.current = null;
      return;
    }
    const svg = document.importNode(safe, true);
    stage.appendChild(svg);
    const diagram = { svg, img: null };
    if (zoomRef.current) {
      zoomRef.current.setDiagram(diagram);
    } else {
      zoomRef.current = createZoomController({
        viewport: viewportRef.current,
        stage,
        diagram,
        readout: readoutRef.current,
        // The top is kept clear for the type and Show code chips.
        insets: { top: 52, right: 16, bottom: 16, left: 16 },
        // Small diagrams are not blown up past their own size when fitted.
        keepOwnMaxWidth: true,
        onChange: (state) => setFitted(state.fitMode),
      });
    }
    zoomRef.current.fit();
  }, [svgMarkup]);

  const zoom = (action) => () => zoomRef.current && action(zoomRef.current);

  return html`
    <div class=${fitted ? 'gen-zoom is-fitted' : 'gen-zoom'}>
      <div
        class="gen-zoom-viewport"
        ref=${viewportRef}
        tabindex="0"
        role="group"
        aria-label="Diagram preview. Drag to move it, scroll to zoom."
      >
        <div class="gen-zoom-stage" ref=${stageRef} />
      </div>
      <div class="gen-zoom-bar" role="toolbar" aria-label="Zoom">
        <button type="button" class="gen-zoom-btn" aria-label="Zoom out" title="Zoom out (−)" onClick=${zoom((z) => z.zoomBy(1 / STEP))}>
          ${zoomIcon('<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4L14 14M5 7h4"/>')}
        </button>
        <button
          type="button"
          class="gen-zoom-btn gen-zoom-readout"
          ref=${readoutRef}
          title="Fit the diagram"
          aria-label="Zoom level. Click to fit the diagram."
          onClick=${zoom((z) => z.fit())}
        >100%</button>
        <button type="button" class="gen-zoom-btn" aria-label="Zoom in" title="Zoom in (+)" onClick=${zoom((z) => z.zoomBy(STEP))}>
          ${zoomIcon('<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4L14 14M5 7h4M7 5v4"/>')}
        </button>
      </div>
    </div>
  `;
}

function Launcher() {
  return html`
    <div class="gen-launcher">
      <img src="./spinner.svg" alt="" class="gen-spinner" />
      <span>Opening Mermaid diagram…</span>
    </div>
  `;
}

function App({ initialContext, inModal }) {
  const [context, setContext] = useState(null);
  const [selection, setSelection] = useState('');
  const [attached, setAttached] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [diagram, setDiagram] = useState({ code: '', title: '', svg: '', error: '' });
  // idle | generating | ready | failed
  const [phase, setPhase] = useState('idle');
  const [failure, setFailure] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState({ text: '', error: false });
  // The Mermaid Chart diagram Mermaid AI works on, and its chat thread.
  const documentRef = useRef('');
  const threadRef = useRef('');
  // True once the diagram is saved for the page or opened in the editor: Close keeps it.
  const keptRef = useRef(false);
  // 'signin' or 'credits' when the failure needs the user to act in Mermaid Chart.
  const [blocked, setBlocked] = useState({ reason: '', upgradeUrl: '' });
  const lastRequestRef = useRef(null);
  // True while the Mermaid Chart sign-in tab is open.
  const [signingIn, setSigningIn] = useState(false);
  const renderTimer = useRef();
  const promptRef = useRef();

  const words = countWords(selection);
  const pageId = context?.content?.id;
  const contentType = context?.content?.type;
  // A live doc, or a page open in the editor: see /forge/ai/insert.
  const contentSubtype = context?.content?.subtype || '';
  const location = context?.location || '';

  const draw = async (code, title) => {
    const result = await renderMermaid(code);
    setDiagram({ code, title, svg: result.svg || '', error: result.error || '' });
    return result;
  };

  const rememberDocument = (id) => {
    if (id) {
      documentRef.current = id;
    }
  };

  /** Asks Mermaid AI for a diagram; `current` set means "update this one with the prompt". */
  const generate = async ({ text, request, current }) => {
    lastRequestRef.current = { text, request, current };
    // For analytics: a first draft, or a follow-up prompt that changes it.
    const aiAction = current ? 'improve' : 'generate';
    let syntaxError = false;
    setPhase('generating');
    setFailure('');
    setBlocked({ reason: '', upgradeUrl: '' });
    setNote({ text: '', error: false });
    try {
      const reply = await remoteInvoke('/forge/ai/generate', {
        method: 'POST',
        body: {
          text,
          prompt: request,
          current,
          documentID: documentRef.current,
          threadID: threadRef.current,
        },
      });
      rememberDocument(reply?.documentID);
      if (reply?.threadID) {
        threadRef.current = reply.threadID;
      }
      if (reply?.status !== 'ok') {
        throw new GenerateError(reply?.status, reply?.upgradeUrl);
      }
      let { code, title } = reply;
      let result = await draw(code, title);
      // One automatic repair by Mermaid AI when Mermaid can't parse the reply.
      if (result.error) {
        const repaired = await remoteInvoke('/forge/ai/repair', {
          method: 'POST',
          body: { code, error: result.error, documentID: documentRef.current },
        }).catch(() => null);
        if (repaired?.status === 'ok') {
          code = repaired.code;
          title = repaired.title || title;
          result = await draw(code, title);
        }
      }
      if (result.error) {
        // Keep the code so the user can fix it under Show code.
        setShowCode(true);
        syntaxError = true;
        throw new Error('The diagram has a syntax error. Fix it under Show code, or try again.');
      }
      setPhase('ready');
      analytics.trackAiDiagramGenerated({ ...AI_COMMAND, aiAction, aiProvider: 'mermaidAI', status: 'success' });
      return true;
    } catch (e) {
      // GenerateError carries Mermaid AI's status (signed-out, ai-credits, no-diagram, …).
      let errorType = 'error';
      if (syntaxError) {
        errorType = 'syntax-error';
      } else if (e instanceof GenerateError && e.status) {
        errorType = e.status;
      }
      analytics.trackAiDiagramGenerated({
        ...AI_COMMAND,
        aiAction,
        aiProvider: 'mermaidAI',
        status: 'error',
        errorType,
        ...(errorType === 'ai-credits' && { limitType: 'aiCredits' }),
      });
      if (e.status === 'signed-out') {
        setBlocked({ reason: 'signin', upgradeUrl: '' });
      } else if (e.status === 'ai-credits') {
        setBlocked({ reason: 'credits', upgradeUrl: e.upgradeUrl || '' });
      }
      setFailure(e.message || 'Generation failed.');
      setPhase('failed');
      return false;
    }
  };

  /** Sign in to Mermaid Chart in a new tab, then repeat the request that needed it. */
  const signInAndRetry = async () => {
    setSigningIn(true);
    setNote({ text: '', error: false });
    try {
      await signIn();
      setSigningIn(false);
      const last = lastRequestRef.current;
      if (last) {
        generate(last);
      }
    } catch (e) {
      setSigningIn(false);
      setNote({ text: e.message || 'Sign-in was not completed.', error: true });
    }
  };

  /** Close deletes the Mermaid AI draft unless it was saved for the page or opened. */
  const close = async () => {
    const draft = documentRef.current;
    if (draft && !keptRef.current) {
      await remoteInvoke('/forge/ai/discard', { method: 'POST', body: { documentID: draft } }).catch((e) =>
        console.error({ err: e.message }, 'discarding the draft failed'),
      );
    }
    view.close();
  };

  useEffect(() => {
    Promise.resolve(initialContext)
      .then((ctx) => {
        const { selectedText, content, location } = selectionContext(ctx);
        setContext({ content, location });
        const text = selectedText;
        setSelection(text);
        if (text.trim()) {
          generate({ text, request: '' });
        } else {
          setAttached(false);
          setPhase('failed');
          setFailure('No text was selected. Describe the diagram below.');
        }
      })
      .catch((e) => {
        setPhase('failed');
        setFailure(`Couldn't read the selection: ${e.message}`);
      });
  }, []);

  const send = async () => {
    const request = prompt.trim();
    const text = attached ? selection : '';
    if (!request && !text) {
      return;
    }
    const current = phase === 'ready' && diagram.code ? diagram.code : '';
    // Cleared straight away so it's clear the prompt was sent; back in the box if it failed.
    setPrompt('');
    if (!(await generate({ text, request, current }))) {
      setPrompt((typed) => typed || request);
    }
  };

  const onPromptKey = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  const onCodeInput = (event) => {
    const next = event.target.value;
    setDiagram((d) => ({ ...d, code: next }));
    clearTimeout(renderTimer.current);
    renderTimer.current = setTimeout(async () => {
      const result = await draw(next, diagram.title);
      setPhase(result.error ? 'failed' : 'ready');
      setFailure(result.error ? 'The diagram has a syntax error.' : '');
    }, 400);
  };

  const savable = phase === 'ready' && diagram.code && diagram.svg && !busy;
  const body = () => ({
    pageId,
    code: diagram.code,
    title: diagram.title,
    previewSvg: diagram.svg,
    ...(documentRef.current ? { documentID: documentRef.current } : {}),
  });

  /**
   * The diagram as the page shows it: drawn as Sync, /Recent and the editor draw it (Mermaid Chart's
   * renderer, the user's editor theme, nodes moved by hand in Mermaid Chart), not the compact preview.
   */
  const drawForPage = async (code) => {
    const { theme, positions } = await drawingInfo(documentRef.current);
    return renderDiagram(code, { theme, positions });
  };

  /**
   * Puts the diagram into the page below the selected text, then reloads the page to show it.
   * @param {{ code: string, title: string, previewSvg: string } | null} [diagramNow] the diagram to
   *   add when it was just drawn (after the editor's Save), as state isn't updated yet
   */
  const saveForPage = async (diagramNow = null, afterSignIn = false) => {
    setBusy('saving');
    setNote({ text: '', error: false });
    try {
      const adding = { ...body(), ...(diagramNow || {}) };
      // Not drawn: sent without it, and the server saves it for /mermaid instead.
      const svg = await drawForPage(adding.code).catch((e) => {
        console.error({ err: e?.message }, 'drawing the diagram for the page failed');
        return undefined;
      });
      const result = await remoteInvoke('/forge/ai/insert', {
        method: 'POST',
        body: {
          ...adding,
          svg,
          contentType,
          contentSubtype,
          location,
          selectedText: attached ? selection : '',
        },
      });
      if (result?.status === 'signed-out' && !afterSignIn) {
        setNote({ text: 'Finish signing in to Mermaid Chart in the new tab…', error: false });
        await signIn();
        return saveForPage(diagramNow, true);
      }
      if (result?.status === 'inserted') {
        keptRef.current = true;
        // Awaited: the reload below would cut it off. Size and caption as aiDiagramConfig sets them.
        await analytics.trackDiagramInsert({
          ...AI_COMMAND,
          trigger: diagramNow ? 'insertDiagram' : 'saveForThisPage',
          size: 'Large',
          hasCaption: Boolean(adding.title),
          diagramID: result.documentID,
        });
        showFlag({
          id: `mermaid-inserted-${Date.now()}`,
          title: 'Diagram added to the page.',
          type: 'success',
          isAutoDismiss: true,
        });
        // The published page shows the new version only after a reload.
        router.reload();
        view.close();
        return;
      }
      if (result?.savedInstead) {
        keptRef.current = true;
        showFlag({
          id: `mermaid-saved-${Date.now()}`,
          title: 'Diagram saved to Mermaid',
          description:
            SAVED_INSTEAD_MESSAGES[result.status] ??
            "The diagram couldn't be added to the page directly. Type /mermaid on this page to add it.",
          type: 'info',
          isAutoDismiss: true,
        });
        view.close();
        return;
      }
      setNote({ text: OPEN_MESSAGES[result?.status] ?? "Couldn't add the diagram to the page.", error: true });
      setBusy('');
    } catch (e) {
      // The remote's path and status are for the log, not the reader.
      console.error({ err: e.message, status: e.status }, 'adding the diagram to the page failed');
      setNote({ text: "Couldn't add the diagram to the page. Please try again.", error: true });
      setBusy('');
    }
  };

  const copyCode = async () => {
    const ok = await copyText(diagram.code);
    setNote(ok ? { text: 'Code copied.', error: false } : { text: "Couldn't copy. Open Show code and copy it from there.", error: true });
  };

  /**
   * Back from the Mermaid Chart editor. Cancel: nothing changed. Save: the editor's code is drawn
   * at once (read back from Mermaid Chart only when it sent none) and added to the page.
   * Closed with Confluence's own × (no payload): the preview is read back, as the editor saves into
   * Mermaid Chart as you type, but nothing is added to the page: only Save does that.
   */
  const refreshAfterEditor = async (payload, documentID, fallback) => {
    if (payload && payload.action !== 'save') {
      return;
    }
    const saved = payload?.action === 'save';
    const title = payload?.title?.trim() || fallback.title;
    let code = payload?.code;
    if (!code) {
      setPhase('generating');
      try {
        const latest = await remoteInvoke(`/forge/diagrams/use?documentID=${encodeURIComponent(documentID)}`, {
          method: 'POST',
        });
        code = latest?.status === 'ready' ? latest.diagram?.code : '';
      } catch (e) {
        console.error({ err: e.message }, 'reading the edited diagram failed');
      }
    }
    const finalCode = code || fallback.code;
    const result = await draw(finalCode, title);
    setPhase(result.error ? 'failed' : 'ready');
    setFailure(result.error ? 'The diagram has a syntax error. Fix it under Show code.' : '');
    if (result.error) {
      return;
    }
    // Save diagram in the editor adds it to the page straight away, like Save for this page.
    if (saved) {
      saveForPage({ code: finalCode, title, previewSvg: result.svg });
    }
  };

  const openInEditor = async (afterSignIn = false) => {
    setBusy('opening');
    setNote({ text: '', error: false });
    try {
      const result = await remoteInvoke('/forge/ai/open-in-editor', { method: 'POST', body: body() });
      if (result.status === 'signed-out' && !afterSignIn) {
        setNote({ text: 'Finish signing in to Mermaid Chart in the new tab…', error: false });
        await signIn();
        return openInEditor(true);
      }
      if (result.status !== 'created') {
        setNote({ text: OPEN_MESSAGES[result.status] ?? "Couldn't open the diagram in the editor.", error: true });
        return;
      }
      keptRef.current = true;
      rememberDocument(result.documentID);
      // The editor full screen in this tab, over this dialog, like /mermaid. If Confluence won't
      // open it (or the editor can't be signed in), a new tab as before.
      const init = result.editPath ? await remoteInvoke('/forge/editor-init').catch(() => null) : null;
      if (init?.mcAccessToken && init.MC_BASE_URL) {
        const { code, title } = diagram;
        try {
          await new Modal({
            size: 'fullscreen',
            context: {
              mode: 'mc-editor',
              url: buildFrameUrl(init.MC_BASE_URL, init.mcAccessToken, result.editPath),
              document: {
                documentID: result.documentID,
                projectID: result.projectID,
                major: result.major,
                minor: result.minor,
                caption: title || '',
                size: 'Large',
              },
            },
            closeOnEscape: false,
            closeOnOverlayClick: false,
            onClose: (payload) => refreshAfterEditor(payload, result.documentID, { code, title }),
          }).open();
          analytics.trackDiagramOpened({ ...AI_COMMAND, trigger: 'openInEditor', diagramID: result.documentID });
          return;
        } catch (e) {
          console.error({ err: e.message }, 'opening the editor over the dialog failed; using a new tab');
        }
      }
      router.open(result.editUrl);
      analytics.trackDiagramOpened({ ...AI_COMMAND, trigger: 'openInEditor', diagramID: result.documentID });
      setNote({ text: 'Opened in Mermaid Chart and saved for this page. Type /mermaid to add it with your edits.', error: false });
    } catch (e) {
      setNote({ text: e.message || "Couldn't open the diagram in the editor.", error: true });
    } finally {
      setBusy('');
    }
  };

  const describeMyself = () => {
    promptRef.current?.focus();
  };

  const typeLabel = diagramTypeLabel(diagram.code);
  const generating = phase === 'generating';

  return html`
    <div class=${inModal ? 'gen gen-in-modal' : 'gen'}>
      <header class="gen-header">
        <img class="gen-logo" src="./design-icons/mermaid-logo.svg" alt="" />
        <h1 class="gen-title">Diagram from your selection</h1>
        <span class="gen-badge">Preview · Only visible to you</span>
        <span class="gen-spacer" />
        <button type="button" class="gen-icon-button gen-close" aria-label="Close" onClick=${close}>
          <${Icon} name="close-fill-header" cls="gen-ic-close" />
        </button>
      </header>

      <section class="gen-body">

      <div class=${showCode ? 'gen-stage gen-stage-split' : 'gen-stage'}>
        <div class="gen-canvas">
          <div class="gen-chips">
            ${typeLabel && html`<span class="gen-chip"><span class="gen-chip-label">${typeLabel}</span></span>`}
            ${diagram.code &&
            html`<button
              type="button"
              class=${showCode ? 'gen-chip gen-chip-code is-on' : 'gen-chip gen-chip-code'}
              aria-pressed=${showCode}
              onClick=${() => setShowCode(!showCode)}
            >
              <${Icon} name="code-fill" cls="gen-ic-code" />
              <span class="gen-chip-label">${showCode ? 'Hide code' : 'Show code'}</span>
            </button>`}
          </div>

          ${generating &&
          html`<div class="gen-canvas-center">
            <img src="./spinner.svg" alt="" class="gen-spinner" />
            <p>${lastRequestRef.current?.current ? 'Updating your diagram…' : 'Drawing your diagram…'}</p>
            ${lastRequestRef.current?.request && html`<p class="gen-sent-prompt">“${lastRequestRef.current.request}”</p>`}
          </div>`}
          ${!generating && diagram.svg && html`<${ZoomPreview} svgMarkup=${diagram.svg} />`}
          ${phase === 'failed' &&
          blocked.reason === 'signin' &&
          html`<div class="gen-blocked" role="alert">
            <img class="gen-blocked-logo" src="./design-icons/mermaid-logo.svg" alt="" />
            <p class="gen-blocked-title">
              ${signingIn ? 'Finish signing in to Mermaid Chart' : 'Sign in to Mermaid Chart'}
            </p>
            <p class="gen-blocked-text">
              ${signingIn
                ? 'Complete sign-in in the new tab. Your diagram is drawn as soon as you are signed in.'
                : 'Mermaid AI draws diagrams with your Mermaid Chart account. Sign in to draw this one.'}
            </p>
            <button type="button" class="gen-btn gen-primary gen-blocked-button" disabled=${signingIn} onClick=${signInAndRetry}>
              ${signingIn && html`<img src="./spinner.svg" alt="" class="gen-button-spinner" />`}
              <span>${signingIn ? 'Waiting for sign-in…' : 'Sign in to Mermaid Chart'}</span>
            </button>
          </div>`}
          ${phase === 'failed' &&
          blocked.reason === 'credits' &&
          html`<div class="gen-blocked" role="alert">
            <img class="gen-blocked-logo" src="./design-icons/mermaid-logo.svg" alt="" />
            <p class="gen-blocked-title">You're out of Mermaid AI credits</p>
            <p class="gen-blocked-text">Upgrade your Mermaid Chart plan to keep drawing diagrams with Mermaid AI.</p>
            ${blocked.upgradeUrl &&
            html`<button type="button" class="gen-btn gen-primary gen-blocked-button" onClick=${() => router.open(blocked.upgradeUrl)}>
              <span>Upgrade plan</span>
            </button>`}
          </div>`}
          ${phase === 'failed' &&
          !blocked.reason &&
          html`<div class="gen-failed" role="alert">
            <span class="gen-failed-pill"><span class="gen-dot" />Generation failed</span>
            <span class="gen-failed-text">${failure}</span>
            ${((attached && words > 0) || prompt.trim()) &&
            html`<button type="button" class="gen-soft" onClick=${() => (lastRequestRef.current ? generate(lastRequestRef.current) : send())}>Try again</button>`}
            <button type="button" class="gen-soft" onClick=${describeMyself}>Describe the steps myself</button>
          </div>`}
        </div>

        ${showCode &&
        html`<textarea
          class="gen-code"
          aria-label="Mermaid code"
          spellcheck="false"
          value=${diagram.code}
          onInput=${onCodeInput}
        />`}
      </div>

      <p class="gen-caption">
        ${attached && words
          ? `Generated by Mermaid AI from your ${words} selected ${words === 1 ? 'word' : 'words'}. They are attached below as context.`
          : 'Generated by Mermaid AI from your prompt.'}
      </p>

      <div class="gen-prompt">
        ${attached &&
        words > 0 &&
        html`<div class="gen-attachments">
          <span class="gen-attachment">
            <${Icon} name="draft-fill" cls="gen-ic-draft" />
            <span class="gen-attachment-label">Selected text · ${words} ${words === 1 ? 'word' : 'words'}</span>
            <button type="button" class="gen-attachment-remove" aria-label="Remove selected text" onClick=${() => setAttached(false)}>
              <${Icon} name="close-fill-chip" cls="gen-ic-close" />
            </button>
          </span>
        </div>`}
        <div class="gen-prompt-body">
          <textarea
            ref=${promptRef}
            class="gen-prompt-input"
            rows="1"
            maxlength="1000"
            placeholder="Add a prompt or more context, e.g. show who signs off at each step"
            value=${prompt}
            onInput=${(e) => setPrompt(e.target.value)}
            onKeyDown=${onPromptKey}
          />
        </div>
        <div class="gen-prompt-bar">
          <button
            type="button"
            class="gen-add"
            title=${!attached && words > 0 ? 'Attach selected text' : 'Add a prompt'}
            aria-label=${!attached && words > 0 ? 'Attach selected text' : 'Add a prompt'}
            onClick=${() => (!attached && words > 0 ? setAttached(true) : promptRef.current?.focus())}
          >
            <${Icon} name="add-fill" box=${24} cls="gen-ic-add" />
          </button>
          <button
            type="button"
            class="gen-send"
            aria-label=${diagram.code ? 'Update diagram' : 'Generate diagram'}
            disabled=${generating || (!prompt.trim() && (phase === 'ready' || !(attached && words)))}
            onClick=${send}
          >
            <${Icon} name="arrow-up-fill" cls="gen-ic-send" />
          </button>
        </div>
      </div>
      </section>

      <footer class="gen-footer">
        <div class="gen-actions">
          <button type="button" class="gen-btn gen-primary" disabled=${!savable} onClick=${() => saveForPage()}>
            <span>${busy === 'saving' ? 'Adding…' : 'Save for this page'}</span>
          </button>
          <button type="button" class="gen-btn gen-secondary" disabled=${!diagram.code || !!busy} onClick=${copyCode}>
            <span>Copy code</span>
          </button>
          <button type="button" class="gen-btn gen-secondary" disabled=${!savable} onClick=${() => openInEditor()}>
            <span>${busy === 'opening' ? 'Opening…' : 'Open in editor'}</span>
          </button>
        </div>
        ${note.text
          ? html`<p class=${note.error ? 'gen-note gen-note-error' : 'gen-note'} role="status">${note.text}</p>`
          : html`<p class="gen-note">Adds the diagram to the page, below the text you selected.</p>`}
      </footer>
    </div>
  `;
}

const root = document.getElementById('generator-content');
view
  .getContext()
  .then(async (ctx) => {
    const modal = ctx?.extension?.modal;
    if (modal?.mode === 'mc-editor') {
      render(html`<${EditorFrame} url=${modal.url} document=${modal.document} />`, root);
      return;
    }
    if (modal) {
      render(html`<${App} initialContext=${ctx} inModal=${true} />`, root);
      return;
    }
    render(html`<${Launcher} />`, root);
    if (!(await openInModal(selectionContext(ctx)))) {
      render(html`<${App} initialContext=${ctx} inModal=${false} />`, root);
    }
  })
  .catch((e) => {
    console.error({ err: e.message }, 'reading the menu context failed');
    render(html`<${App} initialContext=${Promise.reject(e)} inModal=${false} />`, root);
  });
