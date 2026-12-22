import { Fragment, h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import htm from 'htm';
import { Modal, view } from '@forge/bridge';
import { Diagram } from './diagram.js';
import { drawingInfo, remoteInvoke } from './remote.js';
import { DiagramSearch } from './search.js';
import { buildFrameUrl, editorPath, insertMacroKey, pickerPath, recentMacroKey } from '../../../utils/frameUrl.js';
import analytics from './analytics.js';
import { EDIT_FROM_PAGE_MODE, editorModalConfig, openEditorConfig } from '../../../shared/js/editorModal.js';
import { autoSyncValueMessage } from '../../../shared/js/macroAdf.js';
import { renderDiagram } from '../viewer/theme.js';
import {
  compressForConfluence,
  calculateDataSize,
  extractBase64ForMacroBody,
  sizeConfig,
  utf8ToBase64,
} from '../../../shared/js/imageUtils.js';

const html = htm.bind(h);

/** True when diagramCode looks like Mermaid text, not PNG/SVG base64. */
function looksLikeMermaidSource(value) {
  if (!value || typeof value !== 'string') {
    return false;
  }
  const text = value.trim();
  if (text.startsWith('data:') || text.startsWith('<svg') || text.startsWith('<?xml')) {
    return false;
  }
  const firstLine = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('%%') && !line.startsWith('---'));
  if (!firstLine) {
    return false;
  }
  return /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|C4|sankey|xychart|block|packet|kanban|architecture|zenuml)/i.test(
    firstLine,
  );
}

// "Insert Mermaid diagram" shows the in-dialog DiagramSearch (search.js, the client's design), whose
// "Search on Mermaid" opens the Mermaid Chart search page (pickerPath). false shows that page alone.
const useNativeSearch = true;

// The slash command this macro came from, for analytics; "Create Mermaid diagram" otherwise.
const COMMANDS = { [insertMacroKey]: 'insertMermaidDiagram', [recentMacroKey]: 'recentMermaidDiagram' };
// A search row saved from the Mermaid AI dialog ("Save for this page"): counted as that command.
const searchCommand = (result) => (result.saved ? 'createMermaidDiagramFromSelectionWithAI' : 'insertMermaidDiagram');

const dropNulls = (obj) =>
  Object.fromEntries(Object.entries(obj).filter(([, value]) => value != null));

export function Form({ mcAccessToken, onLogout }) {
  const [iframeURL, setIframeURL] = useState('');
  const [initialized, setInitialized] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // Which slash command added the macro: "Insert" opens search, "Create" the picker.
  const [moduleKey, setModuleKey] = useState();
  // "Insert Mermaid diagram" opens the diagram search (design 19b) instead of the picker.
  const [showSearch, setShowSearch] = useState(false);
  // A diagram saved for this page from selected text (designs 18–20), listed first in the search.
  const [saved, setSaved] = useState(null);
  const [searchState, setSearchState] = useState({ busy: false, error: '' });
  const pageIdRef = useRef('');
  // Set while Mermaid Chart's search was opened from the in-dialog search, so leaving it goes back.
  const searchDataRef = useRef(null);
  const saveInFlightRef = useRef(false);
  const iframeRef = useRef();
  // Opened by "Edit" on a published page (a Forge modal), not by Confluence's macro editor.
  const fromPageRef = useRef(false);
  // The signed-in Confluence user: a diagram they add follows their global auto-sync (macroAdf isAutoSyncOn).
  const accountIdRef = useRef('');
  // For analytics: the macro had a diagram when opened (an edit, not an insert), and its command.
  const editingRef = useRef(false);
  const commandRef = useRef('createMermaidDiagram');

  /** Records the diagram saved into the macro; `trigger`: search's Insert, else the Mermaid Chart editor's button. */
  const trackSaved = (config, trigger) =>
    (editingRef.current ? analytics.trackDiagramEdit : analytics.trackDiagramInsert)({
      command: commandRef.current,
      trigger: trigger ?? (editingRef.current ? 'saveDiagram' : 'insertDiagram'),
      source: 'editPage',
      size: config.size,
      hasCaption: Boolean(config.caption),
      diagramID: config.documentID,
    });

  const buildUrl = (pathname) => buildFrameUrl(window.MC_BASE_URL, mcAccessToken, pathname);

  const [data, setData] = useState({
    caption: '',
    size: 'Medium',
  });
  const dataRef = useRef();
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const saveDiagram = async (trigger) => {
    if (saveInFlightRef.current) {
      return;
    }
    saveInFlightRef.current = true;
    try {
      setIsSaving(true);

      const { diagramImage: rawImage, ...saveData } = dataRef.current;
      const imageCandidate =
        rawImage != null && rawImage !== ''
          ? rawImage
          : typeof saveData.diagramCode === 'string' &&
              !looksLikeMermaidSource(saveData.diagramCode)
            ? saveData.diagramCode
            : rawImage;
      let diagramImage =
        imageCandidate != null && imageCandidate !== ''
          ? extractBase64ForMacroBody(imageCandidate) || imageCandidate
          : imageCandidate;

      const mermaidSource =
        saveData.mcSourceCode ||
        (looksLikeMermaidSource(saveData.diagramCode) ? saveData.diagramCode : '') ||
        '';

      // The page shows the diagram drawn from its code, as Sync draws it; the image the editor
      // sends is used only for a diagram without code. Code with an error is not saved.
      let mcUpdatedAt;
      if (mermaidSource) {
        const { theme, positions, mcUpdatedAt: savedAt } = await drawingInfo(saveData.documentID);
        let svg;
        try {
          svg = await renderDiagram(mermaidSource, { theme, positions });
        } catch (error) {
          console.warn({ err: error?.message }, 'The diagram has an error');
          throw new Error('This diagram has an error. Open it in the editor, fix it, then save again.');
        }
        diagramImage = utf8ToBase64(svg);
        mcUpdatedAt = savedAt;
      }

      // Resubmit every Connect field so the first Forge save keeps legacy params.
      const macroParams = dropNulls({
        documentID: saveData.documentID,
        projectID: saveData.projectID,
        major: saveData.major,
        minor: saveData.minor,
        caption: saveData.caption,
        diagramCode: diagramImage,
        mcSourceCode: mermaidSource,
        mcUpdatedAt,
        mcDiagramType: saveData.mcDiagramType || 'unknown',
        size: saveData.size,
        autoSync: saveData.autoSync,
        // Kept when someone else edits it: the diagram stays with whoever added it.
        ownerAccountId: saveData.ownerAccountId || accountIdRef.current || null,
        updatedAt: String(Date.now()),
      });

      // Forge has no macro body — only config. Size is the submitted config only.
      let configSize = calculateDataSize(macroParams);
      console.info({ configSize, limit: sizeConfig.maxRequestSize }, 'Forge save config size');

      if (diagramImage && diagramImage.length > 0 && configSize > sizeConfig.maxRequestSize) {
        const compressed = await compressForConfluence(diagramImage);
        macroParams.diagramCode = compressed;
        configSize = calculateDataSize(macroParams);
        console.info({ configSize, limit: sizeConfig.maxRequestSize }, 'Forge save config size after compress');
        if (configSize > sizeConfig.maxRequestSize) {
          throw new Error(
            `Diagram is too complex (${(configSize / 1024).toFixed(2)}KB). Try simplifying your diagram or reducing the number of elements.`,
          );
        }
      }

      if (!macroParams.diagramCode) {
        throw new Error('Missing diagram image — cannot save empty preview to Confluence.');
      }

      if (fromPageRef.current) {
        // Opened by "Edit" on the page: the page saves it (into the draft, or Sync on a published page).
        await view.close({ saved: true, config: macroParams });
      } else {
        // Sent first: the dialog closes on submit. Everything that could fail is done.
        trackSaved(macroParams, trigger);
        await view.submit({ config: macroParams });
      }
    } catch (error) {
      console.error({ err: error.message }, 'Save failed');

      let errorMessage = 'Unable to save diagram.';
      if (error.message && error.message.includes('too complex')) {
        errorMessage = error.message;
      } else if (error.message && error.message.includes('413')) {
        errorMessage =
          'Diagram is too large for Confluence. Please simplify your diagram by reducing the number of elements, text length, or complexity.';
      } else if (error.message) {
        errorMessage += ` ${error.message}`;
      }
      alert(errorMessage);
      setIsSaving(false);
    } finally {
      saveInFlightRef.current = false;
    }
  };

  /**
   * The diagram in the full-screen editor that "Edit" on the page uses, as this dialog is too small
   * for it: "Open" in the insert command's search, and the pencil on a diagram added with Insert
   * (its dialog keeps the search card's size). Saving there saves the macro through this dialog.
   * @param {object} config what the editor opens (editorModalConfig)
   * @param {{ base?: object, closeIfCancelled?: boolean }} [options] `base`: the macro's own config,
   *   kept under what the editor saves (auto-sync, owner); `closeIfCancelled`: closing the editor
   *   without saving closes this dialog too, as there is nothing else to do in it
   * @returns {Promise<boolean>} false when Confluence wouldn't open it
   */
  const openInFullEditor = (config, { base = {}, closeIfCancelled = false } = {}) => {
    if (!config) {
      return Promise.resolve(false);
    }
    return new Modal({
      resource: 'editor',
      size: 'fullscreen',
      // Escape is for the editor (closing its menus), not for leaving it.
      closeOnEscape: false,
      closeOnOverlayClick: false,
      context: { mode: EDIT_FROM_PAGE_MODE, config },
      onClose: (payload) => {
        if (payload?.saved) {
          // The diagram stays with whoever added it, as when it is edited in this dialog.
          const owner = base.ownerAccountId ? { ownerAccountId: base.ownerAccountId } : {};
          const config = { ...base, ...payload.config, ...owner };
          trackSaved(config);
          view.submit({ config }).catch((error) => {
            console.error({ err: error.message }, 'Inserting the diagram from the full editor failed');
          });
        } else if (closeIfCancelled) {
          view.close();
        }
      },
    })
      .open()
      .then(
        () => true,
        (error) => {
          console.error({ err: error.message }, 'Opening the full editor failed');
          return false;
        },
      );
  };

  /**
   * "Open" on a search result: in the full-screen editor at Large, captioned with its title, as
   * Insert adds it (design 20). Without the title (it can't be read) the caption is left empty.
   */
  const openSearchResult = async (config) => {
    if (!config) {
      return;
    }
    const prepared = await remoteInvoke(
      `/forge/diagrams/use?documentID=${encodeURIComponent(config.documentID)}`,
      { method: 'POST' },
    ).catch((error) => {
      console.warn({ err: error?.message }, 'Reading the diagram title failed');
      return null;
    });
    const title = prepared?.status === 'ready' ? prepared.diagram?.title : '';
    if (await openInFullEditor({ ...config, caption: title || '', size: 'Large' })) {
      analytics.trackDiagramOpened({
        command: commandRef.current,
        trigger: 'open',
        source: 'editPage',
        diagramID: config.documentID,
      });
    }
  };

  // Mermaid Chart's search focuses its field, but keystrokes reach it only once its frame has focus.
  const focusFrame = (event) => event.currentTarget.focus();

  /** Back from Mermaid Chart's search to the in-dialog search it was opened from; false if it wasn't. */
  const backToSearch = () => {
    if (!searchDataRef.current) {
      return false;
    }
    setIframeURL('');
    dataRef.current = searchDataRef.current;
    setData(searchDataRef.current);
    searchDataRef.current = null;
    setShowSearch(true);
    return true;
  };

  const searchOnMermaid = () => {
    commandRef.current = 'insertMermaidDiagram';
    searchDataRef.current = dataRef.current;
    setShowSearch(false);
    setIframeURL(buildUrl(pickerPath(insertMacroKey)));
  };

  const onOpenFrame = (url) => {
    setIframeURL(url);
  };

  useEffect(() => {
    (async () => {
      const context = await view.getContext();
      accountIdRef.current = context?.accountId ?? '';
      setModuleKey(context?.moduleKey);
      commandRef.current = COMMANDS[context?.moduleKey] ?? 'createMermaidDiagram';
      const modal = context?.extension?.modal;
      fromPageRef.current = modal?.mode === EDIT_FROM_PAGE_MODE;
      const config = (fromPageRef.current ? modal.config : context?.extension?.config) || {};
      const {
        __bodyContent,
        ...params
      } = config;

      const next = {
        caption: '',
        size: 'Medium',
        ...params,
      };
      // Legacy Connect plain-text body is exposed once as __bodyContent.
      if (__bodyContent && !next.diagramImage && !looksLikeMermaidSource(__bodyContent)) {
        next.diagramImage = __bodyContent;
      } else if (!next.diagramImage && next.diagramCode && !looksLikeMermaidSource(next.diagramCode)) {
        next.diagramImage = next.diagramCode;
      }

      setData(next);
      dataRef.current = next;
      editingRef.current = Boolean(params.documentID);

      // A new "Insert" macro searches the user's diagrams, a saved one for this page first.
      const pageId = context?.extension?.content?.id;
      pageIdRef.current = pageId ? String(pageId) : '';
      const searching =
        useNativeSearch && !params.documentID && context?.moduleKey === insertMacroKey;
      setShowSearch(searching);
      if (searching && pageIdRef.current) {
        try {
          const found = await remoteInvoke(
            `/forge/ai/saved?pageId=${encodeURIComponent(pageIdRef.current)}`,
          );
          setSaved(found?.saved || null);
        } catch (e) {
          console.error({ err: e.message }, 'saved diagram lookup failed');
        }
      }
      setInitialized(true);

      if (params.documentID) {
        // The pencil on a diagram added with Insert opens this dialog at the search card's size.
        const editInFullScreen = context?.moduleKey === insertMacroKey && !fromPageRef.current;
        if (!editInFullScreen || !(await openInFullEditor(editorModalConfig(params), { base: params, closeIfCancelled: true }))) {
          setIframeURL(buildUrl(editorPath(params)));
        }
      }
    })().catch((e) => {
      console.error({ err: e.message }, 'Failed to load macro config');
      setInitialized(true);
    });

    window.onmessage = function (e) {
      // Only the Mermaid Chart editor iframe we opened may save, cancel or log out.
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) {
        return;
      }
      if (!e.data || typeof e.data !== 'object') {
        return;
      }
      const action = e.data.action;
      const messageType = e.data.type;
      if (
        messageType === 'mermaid-chart-confluence-back' &&
        e.data.action === 'navigateBack'
      ) {
        if (!backToSearch()) {
          setIframeURL('');
          view.close();
        }
        return;
      }

      if (messageType === 'mermaid-chart-confluence-back' && action === 'openEditor') {
        openSearchResult(openEditorConfig(e.data.data));
        return;
      }

      // Opened by "Edit" on the page: Cancel closes, as there is no other diagram to pick here
      // (the page can only update the diagram it shows). Save goes through saveDiagram below.
      if (fromPageRef.current && action === 'cancel') {
        setIframeURL('');
        view.close();
        return;
      }

      switch (action) {
        case 'cancel':
          if (!backToSearch()) {
            setIframeURL('');
          }
          break;

        case 'logout':
          onLogout();
          setIframeURL('');
          break;

        // "Default diagram settings" saved in Mermaid Chart: the user's global auto-sync.
        case 'autoSync':
          if (typeof e.data.data?.autoSync === 'boolean') {
            remoteInvoke('/forge/auto-sync', { method: 'POST', body: { autoSync: e.data.data.autoSync } }).catch((error) =>
              console.error({ err: error?.message }, 'Saving the global auto-sync failed'),
            );
          }
          break;

        // The same dialog asks for the saved value, so its switch shows it and not a stale local copy.
        case 'getAutoSync':
          if (accountIdRef.current) {
            remoteInvoke(`/forge/auto-sync?owner=${encodeURIComponent(accountIdRef.current)}`)
              .then((setting) => e.source.postMessage(autoSyncValueMessage(setting), e.origin))
              .catch((error) => console.error({ err: error?.message }, 'Reading the global auto-sync failed'));
          }
          break;

        case 'save': {
          const saveDataWithDefaults = {
            caption: e.data.data.caption || '',
            size: e.data.data.size || 'Medium',
            ...e.data.data,
          };
          setData((prev) => {
            const merged = { ...prev, ...saveDataWithDefaults };
            dataRef.current = merged;
            return merged;
          });
          setIsSaving(true);
          setTimeout(() => {
            saveDiagram();
            setIframeURL('');
          }, 50);
          break;
        }
      }
    };
  }, []);

  const failureMessages = {
    'signed-out': 'Sign in to Mermaid Chart again, then try once more.',
    'limit-reached': 'Your Mermaid Chart plan has reached its diagram limit.',
    'no-project': 'Your Mermaid Chart account has no project to save the diagram in.',
    'render-error': "Mermaid Chart couldn't draw this diagram.",
    deleted: 'This diagram has been deleted in Mermaid Chart.',
    'no-access': "You don't have access to this diagram any more.",
  };

  /** The picked result as it is now in Mermaid Chart, or null after telling the user why not. */
  const prepareResult = async (result) => {
    const prepared = result.saved
      ? await remoteInvoke(`/forge/ai/saved/use?pageId=${encodeURIComponent(pageIdRef.current)}`, {
          method: 'POST',
        })
      : await remoteInvoke(
          `/forge/diagrams/use?documentID=${encodeURIComponent(result.diagram.documentID)}`,
          { method: 'POST' },
        );
    if (prepared.status === 'none') {
      setSaved(null);
      setSearchState({ busy: false, error: 'The saved diagram has already been used.' });
      return null;
    }
    if (prepared.status !== 'ready') {
      setSearchState({
        busy: false,
        error: failureMessages[prepared.status] ?? "Couldn't add the diagram. Please try again.",
      });
      return null;
    }
    if (result.saved) {
      setSaved(null);
    }
    return prepared.diagram;
  };

  // Design 20: inserted at Large (content width), captioned with the diagram title.
  const macroDataFor = (diagram) => ({
    ...dataRef.current,
    documentID: diagram.documentID,
    projectID: diagram.projectID,
    major: diagram.major,
    minor: diagram.minor,
    caption: diagram.title || '',
    size: 'Large',
    // saveDiagram draws the SVG from the code.
    ...(diagram.code ? { mcSourceCode: diagram.code } : {}),
  });

  const insertResult = async (result) => {
    setSearchState({ busy: true, error: '' });
    try {
      const diagram = await prepareResult(result);
      if (!diagram) {
        return;
      }
      const merged = macroDataFor(diagram);
      dataRef.current = merged;
      setData(merged);
      commandRef.current = searchCommand(result);
      // On success the editor closes; on failure saveDiagram has already told the user.
      await saveDiagram('insert');
      setSearchState({ busy: false, error: '' });
    } catch (e) {
      console.error({ err: e.message }, 'inserting diagram failed');
      setSearchState({ busy: false, error: "Couldn't add the diagram. Please try again." });
    }
  };

  // Open: the diagram in the full-screen editor, at Large with its title as caption as Insert adds
  // it (design 20); its Save inserts it into the page, closing it comes back to this search.
  const openResult = async (result) => {
    setSearchState({ busy: true, error: '' });
    try {
      const diagram = result.saved ? await prepareResult(result) : result.diagram;
      if (!diagram) {
        return;
      }
      const { documentID, projectID, title } = diagram;
      commandRef.current = searchCommand(result);
      const opened = await openInFullEditor(
        editorModalConfig({ documentID, projectID, caption: title || '', size: 'Large' }),
      );
      if (opened) {
        analytics.trackDiagramOpened({ command: commandRef.current, trigger: 'open', source: 'editPage', diagramID: documentID });
      }
      setSearchState({ busy: false, error: opened ? '' : "Couldn't open the diagram. Please try again." });
    } catch (e) {
      console.error({ err: e.message }, 'opening diagram failed');
      setSearchState({ busy: false, error: "Couldn't open the diagram. Please try again." });
    }
  };

  if (iframeURL) {
    const iframeData = {
      document: data,
      // Mermaid Chart sends its settings messages to this origin only, never to every window.
      parentOrigin: window.location.origin,
    };
    return html`
      <div class="iframe-container">
        <iframe
          ref=${iframeRef}
          src="${iframeURL}"
          name="${JSON.stringify(iframeData)}"
          onLoad=${focusFrame}
        />
      </div>
    `;
  }

  if (!initialized) {
    return html`
      <div id="page-spinner">
        <img src="./spinner.svg" alt="Loading" />
      </div>
    `;
  }

  if (showSearch && !data.documentID) {
    return html`
      <div class="ds-page">
        <${DiagramSearch}
          saved=${saved}
          busy=${searchState.busy || isSaving}
          error=${searchState.error}
          onInsert=${insertResult}
          onOpen=${openResult}
          onCreate=${() => {
            setShowSearch(false);
            setIframeURL(buildUrl(pickerPath('mermaid')));
          }}
          onSearchOnMermaid=${searchOnMermaid}
          onClose=${() => view.close()}
        />
      </div>
    `;
  }

  return html`
    <${Fragment}>
      ${isSaving &&
      html`
        <div class="saving-indicator">Saving diagram...</div>
      `}
      <div class="wrapper">
        <${Diagram}
          document=${data}
          onOpenFrame=${onOpenFrame}
          mcAccessToken=${mcAccessToken}
          moduleKey=${moduleKey}
        />
      </div>
    <//>
  `;
}
