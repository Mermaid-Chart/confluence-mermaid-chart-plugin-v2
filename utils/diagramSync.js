/**
 * Fetches a macro's diagram as it is now in Mermaid Chart, for the Sync button on the diagram.
 */

// Mermaid Chart's 404 messages (collab `C.DocumentDoesNotExistError` / `C.DocumentNotAccessibleError`).
const deletedMessage = 'Sorry, this diagram has been deleted and is no longer accessible.';
const noAccessMessage = 'Sorry, you do not have access to this diagram.';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readMessage(response) {
  try {
    const body = await response.json();
    return typeof body?.message === 'string' ? body.message : '';
  } catch {
    return '';
  }
}

/** Why the diagram couldn't be loaded, from Mermaid Chart's answer. */
async function failureStatus(response) {
  if (response.status === 401) {
    return 'signed-out';
  }
  if (response.status === 403) {
    return 'no-access';
  }
  if (response.status !== 404) {
    return 'error';
  }
  const message = await readMessage(response);
  if (message === deletedMessage) {
    return 'deleted';
  }
  return message === noAccessMessage ? 'no-access' : 'unavailable';
}

/**
 * The user's editor theme in Mermaid Chart, which the editor draws with when the diagram sets none.
 * '' when it can't be read: the plugin then uses the diagram type's default, as the editor does.
 */
async function fetchUserTheme(baseURL, headers, fetchImpl) {
  try {
    const response = await fetchImpl(`${baseURL}/rest-api/users/me`, { headers });
    const theme = response.ok ? (await response.json())?.mermaidTheme : '';
    // Only a theme name goes on to Mermaid.
    return typeof theme === 'string' && /^[\w-]+$/.test(theme) ? theme : '';
  } catch {
    return '';
  }
}

/**
 * Everything the plugin needs to draw the diagram itself as Mermaid Chart's editor does: the code,
 * the places of nodes moved by hand (`positions`) and the user's theme. Nothing is rendered here.
 * `since`: Mermaid Chart's last-saved time stored on the page. When the diagram still has it, the
 * answer is 'unchanged'.
 * @returns {Promise<
 *   | { status: 'synced', code: string, mcUpdatedAt: string, positions?: object, theme: string }
 *   | { status: 'unchanged' | 'deleted' | 'no-access' | 'unavailable' | 'signed-out' | 'error' }
 * >}
 */
export async function fetchLatestDiagram({ baseURL, token, documentID, since = '', fetchImpl = fetch }) {
  if (!uuidPattern.test(documentID ?? '')) {
    return { status: 'error' };
  }
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };

  const documentResponse = await fetchImpl(`${baseURL}/rest-api/documents/${documentID}`, {
    headers,
  });
  if (!documentResponse.ok) {
    return { status: await failureStatus(documentResponse) };
  }
  const { code, updatedAt, positions } = await documentResponse.json();
  if (typeof code !== 'string' || !code.trim()) {
    return { status: 'error' };
  }
  const mcUpdatedAt = typeof updatedAt === 'string' ? updatedAt : '';
  if (since && mcUpdatedAt === since) {
    return { status: 'unchanged' };
  }
  return {
    status: 'synced',
    code,
    mcUpdatedAt,
    ...(positions && typeof positions === 'object' && { positions }),
    theme: await fetchUserTheme(baseURL, headers, fetchImpl),
  };
}
