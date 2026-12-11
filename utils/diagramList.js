/**
 * The signed-in user's Mermaid Chart diagrams, for the "Insert Mermaid diagram" search
 * (design 19b), and an existing diagram turned into macro config when one is picked.
 */

import { fetchLatestDiagram } from './diagramSync.js';

/** Projects read per search; the rest are skipped so the list stays quick to load. */
const maxProjects = 25;
/** Diagrams returned per search, most recently changed first. */
export const maxDiagrams = 200;

const timeOf = (value) => {
  const time = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(time) ? time : 0;
};

/** One search result from a Mermaid Chart document, or null when it can't be inserted. */
export function diagramListItem(document, project) {
  const documentID = document?.documentID;
  if (typeof documentID !== 'string' || !documentID) {
    return null;
  }
  return {
    documentID,
    projectID: document.projectID ?? project?.id ?? '',
    major: document.major ?? 0,
    minor: document.minor ?? 1,
    title: typeof document.title === 'string' && document.title.trim() ? document.title.trim() : 'Untitled diagram',
    projectTitle: typeof project?.title === 'string' ? project.title : '',
    updatedAt: timeOf(document.updatedAt ?? document.updated ?? document.lastEdited ?? document.createdAt),
  };
}

/**
 * Every diagram the user can see, newest first.
 * @returns {Promise<{ status: 'ok', diagrams: ReturnType<typeof diagramListItem>[] } | { status: 'signed-out' | 'error' }>}
 */
export async function listMermaidChartDiagrams({ baseURL, token, fetchImpl = fetch }) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const projectsResponse = await fetchImpl(`${baseURL}/rest-api/projects`, { headers });
  if (!projectsResponse.ok) {
    console.error({ status: projectsResponse.status }, 'Mermaid Chart: listing projects failed');
    return { status: projectsResponse.status === 401 ? 'signed-out' : 'error' };
  }
  const projects = await projectsResponse.json();
  if (!Array.isArray(projects)) {
    return { status: 'error' };
  }

  const perProject = await Promise.all(
    projects.slice(0, maxProjects).map(async (project) => {
      try {
        const response = await fetchImpl(
          `${baseURL}/rest-api/projects/${encodeURIComponent(project.id)}/documents`,
          { headers },
        );
        if (!response.ok) {
          return [];
        }
        const documents = await response.json();
        return Array.isArray(documents) ? documents.map((d) => diagramListItem(d, project)) : [];
      } catch (e) {
        console.error({ err: e.message }, 'Mermaid Chart: listing diagrams failed');
        return [];
      }
    }),
  );

  const diagrams = perProject
    .flat()
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, maxDiagrams);
  return { status: 'ok', diagrams };
}

/**
 * An existing Mermaid Chart diagram as it is now, ready to insert as macro config.
 * @returns {Promise<
 *   | { status: 'ready', diagram: { documentID, projectID, major, minor, title, code, svg } }
 *   | { status: 'signed-out' | 'deleted' | 'no-access' | 'unavailable' | 'error' }
 * >}
 */
export async function prepareExistingDiagram({ baseURL, token, documentID, fetchImpl = fetch }) {
  if (!/^[0-9a-f-]{36}$/i.test(documentID ?? '')) {
    return { status: 'error' };
  }
  const response = await fetchImpl(`${baseURL}/rest-api/documents/${encodeURIComponent(documentID)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  if (!response.ok) {
    return { status: response.status === 401 ? 'signed-out' : response.status === 403 ? 'no-access' : 'error' };
  }
  const document = await response.json();
  const latest = await fetchLatestDiagram({ baseURL, token, documentID, fetchImpl });
  if (latest.status !== 'synced') {
    return { status: latest.status };
  }
  return {
    status: 'ready',
    diagram: {
      documentID,
      projectID: document.projectID,
      major: document.major ?? 0,
      minor: document.minor ?? 1,
      title: typeof document.title === 'string' ? document.title : '',
      code: latest.code,
      svg: latest.svg,
    },
  };
}
