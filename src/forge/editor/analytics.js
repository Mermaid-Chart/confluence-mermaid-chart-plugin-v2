import { remoteInvoke } from './remote.js';

/**
 * Every Confluence event for Mixpanel. Each one goes to our server's /forge/track (routes/forge.js),
 * which sends it to Mermaid Chart's /rest-api/plugins/pulse with pluginSource "confluence", as the
 * user's Mermaid Chart account (or this browser's id when they aren't signed in there).
 * Call them once what they record has succeeded.
 *
 * Parameters mean the same in every event, and their values are the names Confluence shows:
 * - command: what the person started from: createMermaidDiagram, insertMermaidDiagram,
 *   recentMermaidDiagram (the slash commands), createMermaidDiagramFromSelectionWithAI (Mermaid AI from text selected on
 *   the page, also for its diagram inserted later from the Insert search) or editDiagram (the
 *   diagram's Edit button)
 * - trigger: the button that did it: insert, open (Insert / Open in search), insertDiagram,
 *   saveDiagram (Mermaid Chart editor), saveForThisPage, openInEditor (Mermaid AI dialog), manual
 *   (the Sync button, which has no label), autoSync (on page load), recentMermaidDiagram (adds the diagram without a dialog)
 * - source: where it happened: editPage, publishedPage or fullscreen
 */

/** This browser's id, for readers who aren't signed in to Mermaid Chart; '' when storage is blocked. */
function getAnalyticsID() {
  const STORAGE_KEY = 'MERMAIDCHART_ANALYTICS_ID';
  try {
    let id = localStorage.getItem(STORAGE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

function sendEvent(eventName, eventID, props = {}) {
  return remoteInvoke('/forge/track', {
    method: 'POST',
    body: { eventName, eventID, props, anonymousID: getAnalyticsID() },
  }).catch((error) => {
    console.error({ err: error?.message }, 'Failed to send analytics event');
  });
}

export default {
  /** Signed in to Mermaid Chart (from the editor, Sync or the AI dialog). */
  trackConnectToMermaidChart() {
    return sendEvent('Confluence Plugin User Logged In', 'CONFLUENCE_PLUGIN_LOGIN');
  },

  /**
   * A new diagram is on the page (same name as the other plugins, so cross-plugin reports count it).
   * props: command, trigger, source, size, hasCaption, diagramID
   */
  trackDiagramInsert(props) {
    return sendEvent('Plugin diagram insert', 'PLUGIN_DIAGRAM_INSERT', props);
  },

  /** A diagram already on the page was changed. props: as trackDiagramInsert. */
  trackDiagramEdit(props) {
    return sendEvent('Plugin diagram edit', 'PLUGIN_DIAGRAM_EDIT', props);
  },

  /** The Mermaid Chart editor opened on a diagram. props: command, trigger, source, diagramID */
  trackDiagramOpened(props) {
    return sendEvent('Confluence diagram opened in editor', 'CONFLUENCE_DIAGRAM_OPENED_IN_EDITOR', props);
  },

  /**
   * Sync finished. props: trigger (manual | autoSync | saveDiagram), source,
   * action (updated | unchanged | invalid | …, what the sync found), diagramID
   */
  trackDiagramSynced(props) {
    return sendEvent('Confluence diagram synced', 'CONFLUENCE_DIAGRAM_SYNCED', props);
  },

  /**
   * A diagram's own settings were saved. props: changedSettings (size | caption | autoSync),
   * size, hasCaption, autoSync, source, diagramID
   */
  trackDiagramSettingsChanged(props) {
    return sendEvent('Confluence diagram settings changed', 'CONFLUENCE_DIAGRAM_SETTINGS_CHANGED', props);
  },

  /** The diagram's link was copied with Share. props: source, diagramID */
  trackDiagramShared(props) {
    return sendEvent('Confluence diagram shared', 'CONFLUENCE_DIAGRAM_SHARED', props);
  },

  /**
   * Mermaid AI answered a prompt. props: command, source, aiAction (generate | improve),
   * aiProvider, status (success | error), errorType, limitType
   */
  trackAiDiagramGenerated(props) {
    return sendEvent('Confluence AI diagram generated', 'CONFLUENCE_AI_DIAGRAM_GENERATED', props);
  },
};
