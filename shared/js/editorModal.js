/**
 * "Edit" on the page (published or being edited) opens the macro's editor resource (src/forge/editor) in a Forge modal,
 * the same Mermaid editor Confluence opens for the macro. The modal context carries this mode and
 * the diagram's macro config; on save the editor closes with `{ saved: true, config }` instead of
 * submitting the macro (view.submit only works in Confluence's own macro editor). The viewer then
 * saves it: in the page editor into the macro's node (updateMacro), on a published page with Sync.
 * Confluence has no supported way for an app to open the macro's own config dialog itself.
 */
export const EDIT_FROM_PAGE_MODE = 'mermaid-edit-from-page';

/** What the editor needs to open the diagram in Mermaid Chart; the image stays out of the context. */
export function editorModalConfig(config = {}) {
    const { documentID, projectID, major, minor, caption, size } = config;
    return Object.fromEntries(
        Object.entries({ documentID, projectID, major, minor, caption, size }).filter(([, value]) => value != null),
    );
}
