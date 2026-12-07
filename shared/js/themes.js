/**
 * Themes a reader can pick in the full-screen view, in the order of the Mermaid Chart VS Code
 * extension (webview/src/themes/previewThemes.ts). `id` is the theme name that
 * @mermaid-chart/mermaid takes. A saved theme (src/forge/viewer/pageThemes.js) is only used if
 * it is on this list.
 */
export const THEMES = [
    { id: 'mc', label: 'Mermaid' },
    { id: 'neo', label: 'Neo' },
    { id: 'neo-dark', label: 'Neo Dark' },
    { id: 'default', label: 'Default' },
    { id: 'forest', label: 'Forest' },
    { id: 'base', label: 'Base' },
    { id: 'dark', label: 'Dark' },
    { id: 'neutral', label: 'Neutral' },
    { id: 'redux-dark', label: 'Redux Dark' },
    { id: 'redux', label: 'Redux' },
    { id: 'redux-color', label: 'Redux Color' },
    { id: 'redux-dark-color', label: 'Redux Dark Color' },
];

/** True for an id on the list (not for '' or anything a caller made up). */
export const isKnownTheme = (themeId) => THEMES.some(({ id }) => id === themeId);
