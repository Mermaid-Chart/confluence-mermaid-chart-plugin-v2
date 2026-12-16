/** Macro key of the "Insert Mermaid diagram" slash command (manifest.yml). */
export const insertMacroKey = 'mermaid-insert';

/** Macro key of the "Recent Mermaid diagram" slash command (manifest.yml). */
export const recentMacroKey = 'mermaid-recent';

const pickerPathname = '/app/plugins/confluence/select?pluginSource=confluence';
const searchPathname = '/app/plugins/confluence/search?pluginSource=confluence';

/** The insert command shows search alone; the create command opens the picker. */
export function pickerPath(moduleKey) {
  return moduleKey === insertMacroKey ? searchPathname : pickerPathname;
}

/**
 * The sign-in frame sets the Mermaid Chart cookie, then redirects. The redirect is encoded
 * so a path with several query parameters reaches the app whole.
 */
export function buildFrameUrl(baseUrl, token, pathname) {
  return `${baseUrl}/oauth/frame/?token=${encodeURIComponent(token)}&redirect=${encodeURIComponent(pathname)}`;
}

/**
 * The Mermaid Chart editor for a diagram: the version saved in the macro, or the latest
 * version for a diagram picked from search, which names none.
 */
export function editorPath({ projectID, documentID, major, minor }) {
  const diagram = `/app/projects/${projectID}/diagrams/${documentID}`;
  const version = major != null && minor != null ? `/version/v${major}.${minor}` : '';
  return `${diagram}${version}/edit?pluginSource=confluence`;
}
