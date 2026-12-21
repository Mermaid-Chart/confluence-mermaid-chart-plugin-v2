/**
 * "Insert Mermaid diagram" (designs 19b and 19c): search the user's Mermaid Chart diagrams,
 * with a diagram saved for this page from selected text listed first. Each result offers
 * Insert (adds it to the page) and Open (opens it in the editor, which inserts on save).
 * "Search on Mermaid" switches to Mermaid Chart's own search page.
 */
import { h } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import htm from 'htm';
import { remoteInvoke } from './remote.js';
import './search.css';

const html = htm.bind(h);

const icon = (name, cls) => html`<img class=${`ds-ic ${cls}`} src=${`./design-icons/${name}.svg`} alt="" />`;

/** "Edited 3d" style age, from a time in ms. */
export function editedAgo(time, now = Date.now()) {
  if (!time) {
    return '';
  }
  const minutes = Math.max(0, Math.round((now - time) / 60000));
  if (minutes < 60) {
    return minutes < 1 ? 'just now' : `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.round(hours / 24);
  if (days < 30) {
    return `${days}d`;
  }
  const months = Math.round(days / 30);
  return months < 12 ? `${months}mo` : `${Math.round(months / 12)}y`;
}

/** The title with the searched text in bold; plain when there's nothing to mark. */
function highlighted(title, needle) {
  const lower = title.toLowerCase();
  const at = needle ? lower.indexOf(needle) : -1;
  // Lowercasing can change a title's length (e.g. "İ"), which would put the bold in the wrong place.
  if (at < 0 || lower.length !== title.length) {
    return title;
  }
  const end = at + needle.length;
  return html`${title.slice(0, at)}<strong class="ds-match">${title.slice(at, end)}</strong>${title.slice(end)}`;
}

const listErrors = {
  'signed-out': 'Sign in to Mermaid Chart again to see your diagrams.',
  error: "Couldn't load your Mermaid Chart diagrams.",
};

export function DiagramSearch({ saved, busy, error, onInsert, onOpen, onCreate, onSearchOnMermaid, onClose }) {
  const [query, setQuery] = useState('');
  const [list, setList] = useState({ loading: true, diagrams: [], error: '' });
  const [active, setActive] = useState(0);
  const needle = query.trim().toLowerCase();
  const inputRef = useRef();
  const listRef = useRef();

  useEffect(() => {
    let cancelled = false;
    remoteInvoke('/forge/diagrams')
      .then((result) => {
        if (cancelled) {
          return;
        }
        if (result?.status === 'ok') {
          setList({ loading: false, diagrams: result.diagrams || [], error: '' });
        } else {
          setList({ loading: false, diagrams: [], error: listErrors[result?.status] || listErrors.error });
        }
      })
      .catch((e) => {
        console.error({ err: e.message }, 'listing diagrams failed');
        if (!cancelled) {
          setList({ loading: false, diagrams: [], error: listErrors.error });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const focusSearch = () => inputRef.current?.focus();
    focusSearch();
    // The browser may keep keyboard focus on the Confluence page when the dialog opens. Once the
    // dialog gets focus (the first click in it), the caret goes to the search field.
    window.addEventListener('focus', focusSearch);
    return () => window.removeEventListener('focus', focusSearch);
  }, []);

  const results = useMemo(() => {
    const all = [
      ...(saved ? [{ key: 'saved', saved: true, title: saved.title, meta: 'Saved for this page' }] : []),
      ...list.diagrams.map((d) => ({
        key: d.documentID,
        diagram: d,
        title: d.title,
        author: d.projectTitle,
        meta: d.updatedAt ? `Edited ${editedAgo(d.updatedAt)}` : '',
      })),
    ];
    return needle ? all.filter((r) => r.title.toLowerCase().includes(needle)) : all;
  }, [saved, list.diagrams, needle]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector('.ds-row.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) {
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setActive((i) => (i + step + results.length) % results.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[active] && !busy) {
        onInsert(results[active]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const nothingAtAll = !list.loading && !list.error && !saved && list.diagrams.length === 0;

  // 19c: no saved or existing diagrams, so the only way forward is creating one.
  if (nothingAtAll) {
    return html`
      <div class="ds" onKeyDown=${onKeyDown}>
        <div class="ds-empty">
          ${icon('mermaid-logo', 'ds-empty-logo')}
          <p class="ds-empty-title">No diagrams yet</p>
          <p class="ds-empty-text">Create your first Mermaid diagram to insert it here.</p>
          <button type="button" class="ds-btn ds-btn-primary" onClick=${onCreate} ref=${inputRef}>
            <span>Create Mermaid diagram</span>
          </button>
        </div>
      </div>
    `;
  }

  let body;
  if (list.loading && !saved) {
    body = html`<p class="ds-status">Loading your diagrams…</p>`;
  } else if (results.length === 0) {
    body = html`<p class="ds-status">${list.error || `No diagrams match “${query.trim()}”.`}</p>`;
  } else {
    body = html`
      <ul class="ds-list" ref=${listRef} role="listbox">
        ${results.map((r, i) => {
          const isActive = i === active;
          return html`
            <li
              key=${r.key}
              class=${`ds-row${isActive ? ' is-active' : ''}`}
              role="option"
              aria-selected=${isActive}
              onMouseEnter=${() => setActive(i)}
              onClick=${() => setActive(i)}
              onDblClick=${() => !busy && onInsert(r)}
            >
              <div class="ds-row-inner">
                <span class="ds-icon-box">${icon('graph-fill', 'ds-ic-graph')}</span>
                <span class="ds-row-title" title=${r.title}>${highlighted(r.title, needle)}</span>
                ${isActive
                  ? html`
                      <span class="ds-row-actions">
                        <button
                          type="button"
                          class="ds-btn ds-btn-secondary"
                          disabled=${busy}
                          onClick=${(e) => {
                            e.stopPropagation();
                            onInsert(r);
                          }}
                        >
                          <span>${busy ? 'Adding…' : 'Insert'}</span>
                        </button>
                        <button
                          type="button"
                          class="ds-btn ds-btn-primary"
                          disabled=${busy}
                          onClick=${(e) => {
                            e.stopPropagation();
                            onOpen(r);
                          }}
                        >
                          <span>Open</span>
                        </button>
                      </span>
                    `
                  : html`
                      <span class="ds-row-meta">
                        ${r.author && html`<span class="ds-author">${r.author}</span>`}
                        ${r.meta && html`<span class="ds-meta">${r.meta}</span>`}
                      </span>
                    `}
              </div>
            </li>
          `;
        })}
      </ul>
    `;
  }

  return html`
    <div class="ds" onKeyDown=${onKeyDown}>
      <div class="ds-header">
        ${icon('mermaid-logo', 'ds-header-logo')}
        <p class="ds-header-text">Find and add your diagram into <strong>Confluence</strong></p>
        <button type="button" class="ds-btn ds-btn-secondary" onClick=${onSearchOnMermaid}>
          <span>Search on Mermaid</span>
        </button>
      </div>

      <label class="ds-field">
        <span class="ds-icon-box">${icon('search-fill', 'ds-ic-search')}</span>
        <input
          ref=${inputRef}
          class="ds-input"
          type="text"
          value=${query}
          onInput=${(e) => setQuery(e.currentTarget.value)}
          aria-label="Search diagrams"
        />
        <kbd class="ds-enter">↵</kbd>
      </label>

      <div class="ds-results">
        <p class="ds-results-title">${needle ? 'Results' : 'Latest'}</p>
        ${body}
        ${error && html`<p class="ds-error" role="alert">${error}</p>`}
      </div>

      <div class="ds-hints">
        <span class="ds-hint">Navigate <span class="ds-keys"><kbd>↑</kbd><kbd>↓</kbd></span></span>
        <span class="ds-hint">Insert <kbd>↵</kbd></span>
        <span class="ds-hint">Close <kbd>Esc</kbd></span>
      </div>
    </div>
  `;
}
