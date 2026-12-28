/**
 * Creates and removes diagrams in the signed-in user's Mermaid Chart account, for AI
 * diagrams made from selected page text.
 */

const jsonHeaders = (token) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/json',
  'Content-Type': 'application/json',
});

/** Logs a failed Mermaid Chart call and turns it into a status. */
async function failure(step, response) {
  const detail = await Promise.resolve(response.text?.()).catch(() => '');
  console.error({ step, status: response.status, detail: String(detail ?? '').slice(0, 500) }, 'Mermaid Chart call failed');
  if (response.status === 401) {
    return { status: 'signed-out' };
  }
  // Free accounts have a diagram limit; Mermaid Chart answers 402/403 when it is reached.
  if (response.status === 402 || response.status === 403) {
    return { status: 'limit-reached' };
  }
  return { status: 'error' };
}

/**
 * Creates an empty diagram in the user's first Mermaid Chart project.
 * @returns {Promise<
 *   | { status: 'created', document: object, documentID: string, projectID: string, major: number, minor: number }
 *   | { status: 'signed-out' | 'no-project' | 'limit-reached' | 'error' }
 * >}
 */
export async function createEmptyMermaidChartDiagram({ baseURL, token, fetchImpl = fetch }) {
  const headers = jsonHeaders(token);
  const projectsResponse = await fetchImpl(`${baseURL}/rest-api/projects`, { headers });
  if (!projectsResponse.ok) {
    return failure('list-projects', projectsResponse);
  }
  const projects = await projectsResponse.json();
  const projectID = Array.isArray(projects) ? projects[0]?.id : undefined;
  if (!projectID) {
    console.error({ projects: JSON.stringify(projects).slice(0, 300) }, 'Mermaid Chart: no project found');
    return { status: 'no-project' };
  }

  const createResponse = await fetchImpl(
    `${baseURL}/rest-api/projects/${encodeURIComponent(projectID)}/documents`,
    { method: 'POST', headers, body: '{}' },
  );
  if (!createResponse.ok) {
    return failure('create-diagram', createResponse);
  }
  const document = await createResponse.json();
  if (!document?.documentID) {
    console.error({ document: JSON.stringify(document).slice(0, 300) }, 'Mermaid Chart: create returned no documentID');
    return { status: 'error' };
  }
  return {
    status: 'created',
    document,
    documentID: document.documentID,
    projectID: document.projectID ?? projectID,
    major: document.major ?? 0,
    minor: document.minor ?? 1,
  };
}

/**
 * Writes `code` and `title` into a diagram. `document` is the diagram as Mermaid Chart
 * returned it; it is read first when not given.
 * @returns {Promise<{ status: 'saved', document: object } | { status: 'signed-out' | 'limit-reached' | 'error' }>}
 *   `document` is the diagram as read before the write (ids and version).
 */
export async function setMermaidChartDiagramCode({ baseURL, token, documentID, code, title, document, fetchImpl = fetch }) {
  const headers = jsonHeaders(token);
  const url = `${baseURL}/rest-api/documents/${encodeURIComponent(documentID)}`;
  let current = document;
  if (!current) {
    const response = await fetchImpl(url, { headers });
    if (!response.ok) {
      return failure('read-diagram', response);
    }
    current = await response.json();
  }
  const setResponse = await fetchImpl(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ ...current, code, title }),
  });
  if (!setResponse.ok) {
    return failure('set-code', setResponse);
  }
  const setResult = await setResponse.json().catch(() => ({}));
  if (setResult?.result === 'failed') {
    console.error({ step: 'set-code', error: String(JSON.stringify(setResult?.error)).slice(0, 500) }, 'Mermaid Chart call failed');
    return { status: 'error' };
  }
  return { status: 'saved', document: current };
}

/**
 * Creates a diagram holding `code` in the user's first Mermaid Chart project.
 * @returns {Promise<
 *   | { status: 'created', documentID: string, projectID: string, major: number, minor: number }
 *   | { status: 'signed-out' | 'no-project' | 'limit-reached' | 'error' }
 * >}
 */
export async function createMermaidChartDiagram({ baseURL, token, code, title, fetchImpl = fetch }) {
  const created = await createEmptyMermaidChartDiagram({ baseURL, token, fetchImpl });
  if (created.status !== 'created') {
    return created;
  }
  const { document, ...ref } = created;
  const set = await setMermaidChartDiagramCode({
    baseURL,
    token,
    documentID: ref.documentID,
    code,
    title,
    document,
    fetchImpl,
  });
  if (set.status !== 'saved') {
    await deleteMermaidChartDiagram({ baseURL, token, documentID: ref.documentID, fetchImpl });
    return set;
  }
  return ref;
}

/** Removes a diagram we created when it could not be used. Never throws. */
export async function deleteMermaidChartDiagram({ baseURL, token, documentID, fetchImpl = fetch }) {
  try {
    await fetchImpl(`${baseURL}/rest-api/documents/${encodeURIComponent(documentID)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (e) {
    console.error({ err: e.message }, 'deleting the unused diagram failed');
  }
}

/**
 * Tells Mermaid Chart a diagram was inserted into Confluence, so its dashboard card shows the
 * Confluence badge. Never throws. Mermaid Chart answers 404 when the user can't edit the diagram,
 * as only editors mark it, so that answer isn't logged.
 */
export async function markInsertedInConfluence({ baseURL, token, documentID, fetchImpl = fetch }) {
  try {
    const response = await fetchImpl(
      `${baseURL}/rest-api/documents/${encodeURIComponent(documentID)}/confluence`,
      { method: 'PUT', headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok && response.status !== 404) {
      console.error({ status: response.status }, 'marking the diagram as inserted into Confluence failed');
    }
  } catch (e) {
    console.error({ err: e.message }, 'marking the diagram as inserted into Confluence failed');
  }
}

/** The Mermaid Chart editor page for a diagram. */
export function mermaidChartEditUrl(baseURL, { projectID, documentID, major, minor }) {
  return `${baseURL}/app/projects/${encodeURIComponent(projectID)}/diagrams/${encodeURIComponent(
    documentID,
  )}/version/v${major}.${minor}/edit`;
}
