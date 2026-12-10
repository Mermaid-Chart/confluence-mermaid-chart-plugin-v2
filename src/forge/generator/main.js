/**
 * "Create Mermaid diagram" dialog (design 05), opened from the menu on text selected in a
 * published page. Mermaid AI drafts a diagram from the selection straight away (as a draft
 * diagram in the user's Mermaid Chart account); the prompt box (with the selection attached as
 * context) continues the same Mermaid AI chat. "Save for this page" keeps it for the
 * /mermaid command on this page (design 18–20): Forge apps can't insert at a selection.
 */
import { h, render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import htm from 'htm';
import { Modal, router, showFlag, view } from '@forge/bridge';
import mermaid from 'mermaid';
import DOMPurify from '../../../shared/vendor/dompurify/purify.es.mjs';
import { installSvgSanitizer } from '../../../shared/js/imageUtils.js';
import { diagramTypeLabel } from '../../../utils/aiPrompt.js';
import { SvgInlinePreview } from '../editor/diagram.js';
import { remoteInvoke } from '../editor/remote.js';
import { signIn } from '../viewer/sync.js';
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

/** What the dialog needs from the menu click: the selection and the page. */
const selectionContext = (ctx) => {
  const source = ctx?.extension?.modal || ctx?.extension || {};
  return { selectedText: source.selectedText || '', content: source.content || null };
};

async function openInModal(ctx) {
  const context = selectionContext(ctx);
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
        throw new Error('The diagram has a syntax error. Fix it under Show code, or try again.');
      }
      setPhase('ready');
      return true;
    } catch (e) {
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
        const { selectedText, content } = selectionContext(ctx);
        setContext({ content });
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
    if (await generate({ text, request, current })) {
      setPrompt('');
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

  const saveForPage = async (afterSignIn = false) => {
    setBusy('saving');
    setNote({ text: '', error: false });
    try {
      const saved = await remoteInvoke('/forge/ai/saved', { method: 'POST', body: body() });
      if (saved?.status === 'signed-out' && !afterSignIn) {
        setNote({ text: 'Finish signing in to Mermaid Chart in the new tab…', error: false });
        await signIn();
        return saveForPage(true);
      }
      keptRef.current = true;
      showFlag({
        id: `mermaid-saved-${Date.now()}`,
        title: 'Saved for this page. Type /mermaid to add it.',
        type: 'success',
        isAutoDismiss: true,
      });
      view.close();
    } catch (e) {
      setNote({ text: `Couldn't save the diagram. ${e.message || ''}`.trim(), error: true });
      setBusy('');
    }
  };

  const copyCode = async () => {
    const ok = await copyText(diagram.code);
    setNote(ok ? { text: 'Code copied.', error: false } : { text: "Couldn't copy. Open Show code and copy it from there.", error: true });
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
      router.open(result.editUrl);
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
            <p>Drawing your diagram…</p>
          </div>`}
          ${!generating && diagram.svg && html`<div class="gen-preview"><${SvgInlinePreview} svgMarkup=${diagram.svg} /></div>`}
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
            <span>${busy === 'saving' ? 'Saving…' : 'Save for this page'}</span>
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
          : html`<p class="gen-note">Then type <strong>/mermaid</strong> on the page: this diagram is first in the list.</p>`}
      </footer>
    </div>
  `;
}

const root = document.getElementById('generator-content');
view
  .getContext()
  .then(async (ctx) => {
    if (ctx?.extension?.modal) {
      render(html`<${App} initialContext=${ctx} inModal=${true} />`, root);
      return;
    }
    render(html`<${Launcher} />`, root);
    if (!(await openInModal(ctx))) {
      render(html`<${App} initialContext=${ctx} inModal=${false} />`, root);
    }
  })
  .catch((e) => {
    console.error({ err: e.message }, 'reading the menu context failed');
    render(html`<${App} initialContext=${Promise.reject(e)} inModal=${false} />`, root);
  });
