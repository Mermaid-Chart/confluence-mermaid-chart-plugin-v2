/**
 * Creates and removes diagrams in the signed-in user's Mermaid Chart account, for AI
 * diagrams made from selected page text.
 */

/**
 * Creates a diagram holding `code` in the user's first Mermaid Chart project.
 * @returns {Promise<
 *   | { status: 'created', documentID: string, projectID: string, major: number, minor: number }
 *   | { status: 'signed-out' | 'no-project' | 'limit-reached' | 'error' }
 * >}
 */
export async function createMermaidChartDiagram({ baseURL, token, code, title, fetchImpl = fetch }) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const failure = async (step, response) => {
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
  };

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

  const setResponse = await fetchImpl(
    `${baseURL}/rest-api/documents/${encodeURIComponent(document.documentID)}`,
    { method: 'PUT', headers, body: JSON.stringify({ ...document, code, title }) },
  );
  const setResult = setResponse.ok ? await setResponse.json().catch(() => ({})) : null;
  if (!setResponse.ok || setResult?.result === 'failed') {
    const outcome = setResponse.ok
      ? (console.error({ step: 'set-code', error: String(JSON.stringify(setResult?.error)).slice(0, 500) }, 'Mermaid Chart call failed'),
        { status: 'error' })
      : await failure('set-code', setResponse);
    await deleteMermaidChartDiagram({ baseURL, token, documentID: document.documentID, fetchImpl });
    return outcome;
  }

  return {
    status: 'created',
    documentID: document.documentID,
    projectID: document.projectID ?? projectID,
    major: document.major ?? 0,
    minor: document.minor ?? 1,
  };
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

/** The Mermaid Chart editor page for a diagram. */
export function mermaidChartEditUrl(baseURL, { projectID, documentID, major, minor }) {
  return `${baseURL}/app/projects/${encodeURIComponent(projectID)}/diagrams/${encodeURIComponent(
    documentID,
  )}/version/v${major}.${minor}/edit`;
}
