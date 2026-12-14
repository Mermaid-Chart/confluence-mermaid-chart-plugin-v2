/**
 * Draws a diagram from its Mermaid source with Mermaid Chart's own Mermaid build
 * (@mermaid-chart/mermaid): in the reader's chosen theme (renderThemed; only the theme id is saved,
 * never this output), or as Mermaid Chart's editor draws it (renderDiagram), which Sync and the
 * editor save into the page.
 *
 * The library is large, so it is imported on first use. The page view loads it only for a diagram
 * that has a theme saved on the page; otherwise only the full-screen view does.
 */

import { THEMES } from '../../../shared/js/themes.js';

// The theme list is shared with the backend, which saves the chosen id into the page.
export { THEMES };

/** The viewport behind a diagram, per theme: dark themes have light text and need a dark canvas. */
export const BACKGROUNDS = { light: '#ffffff', dark: '#1d2125' };

/** Same rule as the VS Code extension: a theme whose name has "dark" in it. */
export const isDarkTheme = (themeId) => typeof themeId === 'string' && themeId.includes('dark');

let mermaidPromise = null;
let renderCount = 0;
// Render ids must be unique across frames, not only within this one: the page frame passes its
// themed SVG (id and all) to the full-screen pop-up, and mermaid.render() first deletes any element
// that already has the id it is about to use. With a per-frame counter alone, the pop-up's first
// render reused the page's `mc-themed-1` and deleted the diagram on screen (a blank pop-up until
// the reader picked a theme).
const frameKey = Math.random().toString(36).slice(2, 8);

function loadMermaid() {
    mermaidPromise ??= import('@mermaid-chart/mermaid')
        .then((module) => module.default ?? module)
        .catch((error) => {
            // Let the next click try again (a failed chunk load is often a dropped connection).
            mermaidPromise = null;
            throw error;
        });
    return mermaidPromise;
}

/**
 * Removes the diagram's own theme settings, so the reader's choice is the one that applies.
 * Mermaid lets a diagram override the site theme in its front matter (`config:`) and in
 * `%%{init: ...}%%` directives, and those would win over mermaid.initialize().
 */
export function withoutThemeSettings(source) {
    return stripDirectiveTheme(stripFrontmatterTheme(String(source ?? '')));
}

const THEME_KEY = /^\s*(theme|themeVariables|themeCSS)\s*:/;
const indentOf = (line) => line.length - line.trimStart().length;

function stripFrontmatterTheme(source) {
    const match = source.match(/^(\s*---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
    if (!match) {
        return source;
    }
    const kept = [];
    let skipBelow = -1;
    for (const line of match[2].split(/\r?\n/)) {
        if (skipBelow >= 0) {
            // Still inside the removed key's block (themeVariables: and its children).
            if (!line.trim() || indentOf(line) > skipBelow) {
                continue;
            }
            skipBelow = -1;
        }
        if (THEME_KEY.test(line)) {
            skipBelow = indentOf(line);
            continue;
        }
        kept.push(line);
    }
    // A `config:` left with nothing under it is an empty value, which Mermaid does not accept as a map.
    const cleaned = kept.filter((line, index) => {
        if (!/^\s*config\s*:\s*$/.test(line)) {
            return true;
        }
        const next = kept.slice(index + 1).find((candidate) => candidate.trim());
        return next !== undefined && indentOf(next) > indentOf(line);
    });
    const body = cleaned.join('\n');
    const rest = source.slice(match[0].length);
    return body.trim() ? `${match[1]}${body}${match[3]}${rest}` : rest;
}

function stripDirectiveTheme(source) {
    return source.replace(/%%\{\s*(?:init|initialize)\s*:[\s\S]*?\}\s*%%/g, (directive) =>
        directive
            // themeVariables takes an object, with at most one level of nesting in practice.
            .replace(/["']?themeVariables["']?\s*:\s*\{(?:[^{}]|\{[^{}]*\})*\}\s*,?/g, '')
            .replace(/["']?(?:theme|themeCSS)["']?\s*:\s*(["'])(?:(?!\1)[\s\S])*\1\s*,?/g, '')
            .replace(/,(\s*\})/g, '$1'),
    );
}

/**
 * The theme the diagram's own source asks for (front matter `config.theme` or an `%%{init}%%`
 * directive), if it is one of THEMES; '' otherwise.
 */
export function declaredTheme(source) {
    const text = String(source ?? '');
    const frontmatter = text.match(/^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
    const fromFrontmatter = frontmatter.match(/^\s+theme\s*:\s*["']?([\w-]+)/m)?.[1];
    const fromDirective = text.match(/%%\{\s*(?:init|initialize)\s*:[\s\S]*?["']?\btheme["']?\s*:\s*["']([\w-]+)["']/)?.[1];
    const declared = fromDirective ?? fromFrontmatter ?? '';
    return THEMES.some(({ id }) => id === declared) ? declared : '';
}

/** `title:` from the diagram's front matter, if it has one. */
export function sourceTitle(source) {
    const frontmatter = String(source ?? '').match(/^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---/);
    const title = frontmatter?.[1].match(/^title\s*:\s*(.+)$/m)?.[1]?.trim();
    return title ? title.replace(/^(["'])(.*)\1$/, '$2') : '';
}

/**
 * Gives the diagram its own background. A dark theme draws light text on nothing, which is
 * unreadable once the diagram sits on the white Confluence page; the full-screen view shows the
 * same colour behind it, so nothing changes there.
 */
function withBackground(markup, color) {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    const root = doc.documentElement;
    if (doc.querySelector('parsererror') || root?.localName?.toLowerCase() !== 'svg') {
        return markup;
    }
    root.style.backgroundColor = color;
    return new XMLSerializer().serializeToString(root);
}

/**
 * Loads the Mermaid library and the chunk for this diagram's type ahead of the first theme pick,
 * by drawing the diagram once and throwing the result away. Without it the first pick has to
 * download about 3 MB first (the 2-3 second pause); with it that happens while the reader looks
 * at the diagram. Never throws: if it fails, the first pick simply loads on demand as before.
 * @param {string} source Mermaid source of the diagram
 */
export async function preloadTheming(source) {
    try {
        await renderThemed(source, 'default');
    } catch (error) {
        console.warn({ err: error?.message }, 'Preloading the theme renderer failed');
    }
}

/**
 * @param {string} source Mermaid source of the diagram (the macro's `mcSourceCode`)
 * @param {string} themeId one of THEMES
 * @returns {Promise<string>} SVG markup
 */
export function renderThemed(source, themeId) {
    return render(withoutThemeSettings(source), themeId, isDarkTheme(themeId) ? BACKGROUNDS.dark : BACKGROUNDS.light);
}

// Diagram types Mermaid Chart's editor draws in redux-color by default (collab util.ts REDUX_COLOR_DIAGRAM_TYPES).
const REDUX_COLOR_TYPES = new Set([
    'agentflow', 'class', 'classDiagram', 'er', 'flowchart', 'flowchart-v2', 'mindmap', 'requirement',
    'sequence', 'state', 'stateDiagram', 'swimlane', 'usecase', 'venn',
]);

/**
 * The theme Mermaid Chart's editor draws a diagram in (collab util.ts getTheme): the diagram's own,
 * else the user's editor theme, else its type's default.
 */
export function editorTheme(source, userTheme, diagramType) {
    return declaredTheme(source) || userTheme || (REDUX_COLOR_TYPES.has(diagramType) ? 'redux-color' : 'default');
}

// The background Mermaid Chart puts behind an exported diagram (collab C.ExportBackgroundWhite / Dark).
const EXPORT_BACKGROUNDS = { light: '#ffffff', dark: '#232030' };

/**
 * Draws the diagram as Mermaid Chart's editor saves it for the plugin (its /raw `type=editor`
 * export): the diagram's own settings kept, the theme from editorTheme, nodes moved by hand at
 * their saved places. Throws when the code has an error, so a broken diagram is never saved.
 * @param {string} source Mermaid source of the diagram
 * @param {{ theme?: string, positions?: object }} [options] the user's editor theme and Mermaid
 *   Chart's saved positions (from /forge/sync)
 * @returns {Promise<string>} SVG markup
 */
export async function renderDiagram(source, { theme = '', positions } = {}) {
    const mermaid = await loadMermaid();
    // Mermaid Chart's build answers with the parsed diagram (detectType alone fails until Mermaid has
    // loaded its diagram types). Code with an error throws here or in render() below.
    const { diagram } = await mermaid.parse(source);
    const themeId = editorTheme(source, theme, diagram?.type ?? '');
    return render(source, themeId, isDarkTheme(themeId) ? EXPORT_BACKGROUNDS.dark : EXPORT_BACKGROUNDS.light, positions);
}

async function render(source, themeId, background, positions) {
    const mermaid = await loadMermaid();
    // securityLevel 'strict' keeps click handlers and raw HTML out; the SVG is sanitized again before mounting.
    mermaid.initialize({
        startOnLoad: false,
        theme: themeId,
        securityLevel: 'strict',
        suppressErrorRendering: true,
    });
    const id = `mc-themed-${frameKey}-${(renderCount += 1)}`;
    try {
        const { svg } = await mermaid.render(id, source, undefined, positions);
        return withBackground(svg, background);
    } finally {
        // A failed render can leave its scratch element in the page.
        document.getElementById(id)?.remove();
        document.getElementById(`d${id}`)?.remove();
    }
}
