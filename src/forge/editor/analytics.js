import { remoteInvoke } from './remote.js';

/**
 * Every Confluence event for Mixpanel. Each one goes to our server's /forge/track (routes/forge.js),
 * which sends it to Mermaid Chart's /rest-api/plugins/pulse with pluginSource "confluence", as the
 * user's Mermaid Chart account (or this browser's id when they aren't signed in there).
 * Call them once what they record has succeeded.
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
   * props: source (createCommand | insertCommand | recentCommand | aiSelection),
   * trigger (quickInsert | mermaidChart), size, hasCaption, diagramID
   */
  trackDiagramInsert(props) {
    return sendEvent('Plugin diagram insert', 'PLUGIN_DIAGRAM_INSERT', props);
  },

  /** A diagram already on the page was changed. props: as trackDiagramInsert, source pageEdit too. */
  trackDiagramEdit(props) {
    return sendEvent('Plugin diagram edit', 'PLUGIN_DIAGRAM_EDIT', props);
  },

  /** The Mermaid Chart editor opened on a diagram. props: source, diagramID */
  trackDiagramOpened(props) {
    return sendEvent('Confluence diagram opened in editor', 'CONFLUENCE_DIAGRAM_OPEN', props);
  },

  /**
   * Sync finished. props: trigger (manual | auto | editorSave), source (editPage | publishedPage),
   * action (updated | unchanged | invalid | …, what the sync found), diagramID
   */
  trackDiagramSynced(props) {
    return sendEvent('Confluence diagram synced', 'CONFLUENCE_DIAGRAM_SYNC', props);
  },

  /**
   * A diagram's own settings were saved. props: changedSettings (size | caption | autoSync),
   * size, hasCaption, autoSync, source (editPage | publishedPage), diagramID
   */
  trackDiagramSettingsChanged(props) {
    return sendEvent('Confluence diagram settings changed', 'CONFLUENCE_DIAGRAM_SETTINGS', props);
  },

  /** The diagram's link was copied. props: source (page | fullscreen), diagramID */
  trackDiagramShared(props) {
    return sendEvent('Confluence diagram shared', 'CONFLUENCE_DIAGRAM_SHARE', props);
  },

  /**
   * Mermaid AI answered a prompt. props: aiAction (generate | improve), aiProvider, status
   * (success | error), errorType, limitType
   */
  trackAiDiagramGenerated(props) {
    return sendEvent('Confluence AI diagram generated', 'CONFLUENCE_AI_DIAGRAM', props);
  },
};
