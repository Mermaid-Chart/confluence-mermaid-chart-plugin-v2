/** Macro key of the "Insert Mermaid diagram" slash command (manifest.yml). */
export const insertMacroKey = 'mermaid-insert';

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
