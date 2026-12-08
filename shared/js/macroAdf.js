/**
 * Writes a diagram into Mermaid Chart macro ADF: Sync into the published page (backend), and
 * "Edit" in the page editor into the macro's own node (viewer, through updateMacro).
 */

const extensionTypes = new Set(['extension', 'bodiedExtension', 'inlineExtension']);

function differs(current, next) {
  return current.diagramCode !== next.diagramCode || current.mcSourceCode !== next.mcSourceCode;
}

/**
 * Writes the diagram into every macro in `adf` linked to `documentID`; `adf` may be a whole
 * page or a single macro node. Forge macros keep their config in `guestParams`; macros saved
 * by the old Connect app keep it in `macroParams` as `{ value }` objects.
 * @returns {{ matched: number, changed: number }}
 */
export function applyDiagramToAdf(adf, documentID, { diagramCode, mcSourceCode, updatedAt }) {
  const next = { diagramCode, mcSourceCode };
  let matched = 0;
  let changed = 0;

  const visit = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    const parameters = extensionTypes.has(node.type) ? node.attrs?.parameters : undefined;
    const guestParams = parameters?.guestParams;
    const macroParams = parameters?.macroParams;
    if (guestParams?.documentID === documentID) {
      matched += 1;
      if (differs(guestParams, next)) {
        Object.assign(guestParams, next, { updatedAt });
        changed += 1;
      }
    } else if (macroParams?.documentID?.value === documentID) {
      matched += 1;
      const current = {
        diagramCode: macroParams.diagramCode?.value,
        mcSourceCode: macroParams.mcSourceCode?.value,
      };
      if (differs(current, next)) {
        for (const [key, value] of Object.entries({ ...next, updatedAt })) {
          macroParams[key] = { value };
        }
        changed += 1;
      }
    }
    for (const child of Array.isArray(node.content) ? node.content : []) {
      visit(child);
    }
  };

  visit(adf);
  return { matched, changed };
}

/**
 * The macro's ADF node (from getMacroContent) with `config` as its whole config, as the macro
 * editor's view.submit would save it. Forge keeps it in `guestParams`; a macro saved by the old
 * Connect app also has `macroParams` ({ value } objects), which get the same values.
 * @returns {object} a new node; the one passed in is not changed
 */
export function withMacroConfig(node, config) {
  if (!node || !extensionTypes.has(node.type)) {
    throw new Error('Not a macro node');
  }
  const parameters = node.attrs?.parameters ?? {};
  const next = { ...parameters, guestParams: { ...config } };
  if (parameters.macroParams && typeof parameters.macroParams === 'object') {
    next.macroParams = { ...parameters.macroParams };
    for (const [key, value] of Object.entries(config)) {
      next.macroParams[key] = { value };
    }
  }
  return { ...node, attrs: { ...node.attrs, parameters: next } };
}
