/**
 * "Edit" on the page (published or being edited) opens the macro's editor resource (src/forge/editor) in a Forge modal,
 * the same Mermaid editor Confluence opens for the macro. The modal context carries this mode and
 * the diagram's macro config; on save the editor closes with `{ saved: true, config }` instead of
 * submitting the macro (view.submit only works in Confluence's own macro editor). The viewer then
 * saves it: in the page editor into the macro's node (updateMacro), on a published page with Sync.
 * Confluence has no supported way for an app to open the macro's own config dialog itself.
 */
export const EDIT_FROM_PAGE_MODE = 'mermaid-edit-from-page';

/**
 * What the editor needs to open the diagram in Mermaid Chart; the image stays out of the context.
 * The source lets Mermaid Chart offer Import (diagram deleted) or a copy (diagram in another account).
 */
export function editorModalConfig(config = {}) {
    const { documentID, projectID, major, minor, caption, size, mcSourceCode } = config;
    return Object.fromEntries(
        Object.entries({ documentID, projectID, major, minor, caption, size, mcSourceCode }).filter(([, value]) => value != null),
    );
}

const isId = (value) => typeof value === 'string' && value !== '';

/**
 * "Open" in the insert command's search: the search page asks for the diagram to be shown
 * in this same full-screen editor modal, as the insert dialog is too small for the editor.
 * Returns the modal config for the diagram, or null when the message does not name one.
 */
export function openEditorConfig(data) {
  if (!isId(data?.documentID) || !isId(data?.projectID)) {
    return null;
  }
  return { documentID: data.documentID, projectID: data.projectID };
}
