/**
 * "Settings" on the diagram (next to Sync): a panel that slides in from the right inside the
 * diagram's box, with Size, Caption, "Auto-sync on page load" and "Edit diagram". Confluence's
 * own side panel is only for UI Kit macros, and the macro's pencil keeps opening the editor.
 * main.js saves what is picked: into the draft in the page editor, into the page otherwise.
 */
import { TOOL_ICONS } from './diagramTools.js';
import './settings.css';

const SIZES = ['Extra Small', 'Small', 'Medium', 'Large', 'Extra Large'];
// Lowercase keys some older macros were saved with (shared/js/constatnts.js IMAGE_SIZES).
const LEGACY_SIZES = { xs: 'Extra Small', small: 'Small', medium: 'Medium', large: 'Large', xl: 'Extra Large' };
export const sizeName = (size) => LEGACY_SIZES[size] ?? (SIZES.includes(size) ? size : 'Medium');

let fieldCount = 0;

/**
 * @param {{
 *   slot: HTMLElement, host: HTMLElement, getConfig: () => object, showAutoSync: boolean,
 *   getAutoSync: () => boolean,
 *   save: (settings: { size: string, caption: string, autoSync: boolean }) => Promise<string>,
 *   openEditor?: () => unknown,
 * }} options
 *   `slot` takes the button and `host` (the diagram's box) the panel. `save` resolves to '' when
 *   saved, or the message to show in the panel. `getAutoSync`: whether the diagram syncs on page
 *   load now (its own switch, or its owner's global one if that changed later).
 */
export function addSettingsControl({ slot, host, getConfig, showAutoSync, getAutoSync, save, openEditor }) {
    const id = (name) => `mc-settings-${name}-${(fieldCount += 1)}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mc-bar-btn mc-settings-btn';
    button.title = 'Diagram settings';
    button.setAttribute('aria-label', 'Diagram settings');
    button.setAttribute('aria-expanded', 'false');
    button.innerHTML = TOOL_ICONS.settings;

    const sizeId = id('size');
    const captionId = id('caption');
    const panel = document.createElement('form');
    panel.className = 'mc-settings';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Diagram settings');
    panel.innerHTML = `
        <div class="mc-settings-head">
            <h2>Mermaid diagram</h2>
            <button type="button" class="mc-settings-close" aria-label="Close settings">${TOOL_ICONS.close}</button>
        </div>
        <label for="${sizeId}">Size</label>
        <div class="mc-settings-select">
            <select id="${sizeId}" name="size">${SIZES.map((name) => `<option>${name}</option>`).join('')}</select>
        </div>
        <label for="${captionId}">Caption</label>
        <input id="${captionId}" name="caption" type="text" maxlength="500" autocomplete="off" />
        <label class="mc-settings-toggle"${showAutoSync ? '' : ' hidden'}>
            <span>Auto-sync on page load</span>
            <input type="checkbox" role="switch" name="autoSync" />
        </label>
        <p class="mc-settings-hint"${showAutoSync ? '' : ' hidden'}>Gets the latest version from Mermaid Chart each time the page opens. Turn it off to keep a theme picked here.</p>
        <hr />
        <button type="button" class="mc-settings-edit"${openEditor ? '' : ' hidden'}>Edit diagram</button>
        <p class="mc-settings-error" role="alert" hidden></p>
        <div class="mc-settings-actions">
            <button type="button" class="mc-settings-cancel">Cancel</button>
            <button type="submit" class="mc-settings-save">Save</button>
        </div>`;
    const field = (name) => panel.elements.namedItem(name);
    const error = panel.querySelector('.mc-settings-error');
    const saveBtn = panel.querySelector('.mc-settings-save');

    slot.appendChild(button);
    host.appendChild(panel);

    const isOpen = () => panel.classList.contains('is-open');
    function open() {
        const config = getConfig();
        field('size').value = sizeName(config.size);
        field('caption').value = config.caption ?? '';
        field('autoSync').checked = getAutoSync();
        error.hidden = true;
        panel.classList.add('is-open');
        host.classList.add('has-settings');
        button.setAttribute('aria-expanded', 'true');
        field('size').focus();
    }
    function close() {
        if (!isOpen()) {
            return;
        }
        panel.classList.remove('is-open');
        host.classList.remove('has-settings');
        button.setAttribute('aria-expanded', 'false');
        button.focus();
    }

    button.addEventListener('click', () => (isOpen() ? close() : open()));
    panel.querySelector('.mc-settings-close').addEventListener('click', close);
    panel.querySelector('.mc-settings-cancel').addEventListener('click', close);
    panel.querySelector('.mc-settings-edit').addEventListener('click', () => {
        close();
        openEditor?.();
    });
    panel.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close();
        }
    });
    panel.addEventListener('submit', async (event) => {
        event.preventDefault();
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        error.hidden = true;
        try {
            const problem = await save({
                size: field('size').value,
                caption: field('caption').value.trim(),
                autoSync: field('autoSync').checked,
            });
            if (problem) {
                error.textContent = problem;
                error.hidden = false;
            } else {
                close();
            }
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save';
        }
    });
}
