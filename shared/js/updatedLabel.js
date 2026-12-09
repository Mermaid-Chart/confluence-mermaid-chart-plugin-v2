/**
 * "Last updated 2 min ago" for the diagram on the page. The time is the macro's own `updatedAt`
 * (ms since 1970, as a string): when the diagram was last saved into this page, by the macro editor
 * (src/forge/editor/form.js) or by Sync (utils/confluencePage.js). It needs no request, so every
 * reader sees it, signed in or not. Macros saved before `updatedAt` existed show no label.
 */

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Past this, a date reads better than "5 months ago".
const RELATIVE_UNTIL = 30 * DAY;

/**
 * @param {string|number|undefined} updatedAt
 * @param {{ now?: number, locale?: string }} [options]
 * @returns {{ text: string, title: string, iso: string } | null} null when there is no usable time
 */
export function describeUpdated(updatedAt, { now = Date.now(), locale } = {}) {
    const time = Number(updatedAt);
    if (!Number.isFinite(time) || time <= 0) {
        return null;
    }
    const date = new Date(time);
    // A clock that runs slightly ahead of the server's still reads "just now".
    const seconds = Math.max(0, Math.round((now - time) / 1000));
    // Short English, as in the design ("Last updated 2 min ago"); the hover text has the full date.
    const count = (n, one, many) => `${n} ${n === 1 ? one : many} ago`;
    let when;
    if (seconds < MINUTE) {
        when = 'just now';
    } else if (seconds < HOUR) {
        when = `${Math.floor(seconds / MINUTE)} min ago`;
    } else if (seconds < DAY) {
        when = count(Math.floor(seconds / HOUR), 'hour', 'hours');
    } else if (seconds < 2 * DAY) {
        when = 'yesterday';
    } else if (seconds < RELATIVE_UNTIL) {
        when = count(Math.floor(seconds / DAY), 'day', 'days');
    } else {
        when = `on ${date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    }
    return {
        text: `Last updated ${when}`,
        title: `Diagram last saved to this page: ${date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}`,
        iso: date.toISOString(),
    };
}
