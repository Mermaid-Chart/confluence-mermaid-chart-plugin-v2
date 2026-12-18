import { invoke } from '@forge/bridge';

/**
 * Call the remote through the macro's resolver function (src/index.js). Returns parsed JSON body on 2xx.
 * `body` is sent as JSON.
 */
export async function remoteInvoke(path, { method = 'GET', body } = {}) {
  const result = await invoke('remote', { path, method, body });
  const status = result.status ?? result.statusCode;
  if (typeof status !== 'number' || status < 200 || status >= 300) {
    const err = new Error(`Remote ${method} ${path} failed (${status})`);
    err.status = status;
    err.body = result.body;
    throw err;
  }
  return typeof result.body === 'string' ? JSON.parse(result.body) : result.body;
}

/**
 * What Sync draws with besides the code: the user's editor theme, the places of nodes moved by
 * hand, and Mermaid Chart's last-saved time (so the page load doesn't sync it again). Empty when
 * it can't be read: the diagram is then drawn with its type's default theme.
 */
export async function drawingInfo(documentID) {
  if (!documentID) {
    return {};
  }
  try {
    const latest = await remoteInvoke(`/forge/sync?${new URLSearchParams({ documentID })}`, { method: 'POST' });
    return latest?.status === 'synced' ? latest : {};
  } catch (error) {
    console.warn({ err: error?.message }, 'Reading the theme and layout from Mermaid Chart failed');
    return {};
  }
}
