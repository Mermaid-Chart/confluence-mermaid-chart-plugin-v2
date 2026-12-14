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
