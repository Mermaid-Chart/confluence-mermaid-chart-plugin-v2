/**
 * Writes a diagram into Mermaid Chart macro ADF: Sync into the published page (backend), and
 * "Edit" in the page editor into the macro's own node (viewer, through updateMacro).
 */

const extensionTypes = new Set(['extension', 'bodiedExtension', 'inlineExtension']);

/** The diagram's "Auto-sync on page load" setting is off (saved as false; Confluence may hand it back as "false"). */
export const isAutoSyncOff = (value) => String(value) === 'false';

/**
 * Whether the diagram syncs on page load. Its owner's global switch (Mermaid Chart's "Default diagram
 * settings", `owner`: { autoSync, at } or null) and the diagram's own switch (`autoSyncAt`, set when it
 * changes in Settings): whichever changed last wins.
 */
export function isAutoSyncOn({ autoSync, autoSyncAt }, owner) {
  if (owner && owner.at > Number(autoSyncAt ?? 0)) {
    return owner.autoSync;
  }
  return !isAutoSyncOff(autoSync);
}

/**
 * The editor's answer when Mermaid Chart's "Default diagram settings" asks for the user's global
 * auto-sync (`setting`: { autoSync, at } as stored, or nothing). null: the user never set one.
 */
export const autoSyncValueMessage = (setting) => ({
  action: 'autoSyncValue',
  data: { autoSync: typeof setting?.autoSync === 'boolean' ? setting.autoSync : null },
});

function differs(current, next) {
  return Object.keys(next).some((key) => current[key] !== next[key]);
}

/**
 * Writes the diagram into every macro in `adf` linked to `documentID`; `adf` may be a whole
 * page or a single macro node. Forge macros keep their config in `guestParams`; macros saved
 * by the old Connect app keep it in `macroParams` as `{ value }` objects.
 * `mcUpdatedAt` (Mermaid Chart's last-saved time) is stored so the next page load can skip an unchanged
 * diagram. With `auto` (the page-load sync) macros whose auto-sync is off are left as they are;
 * `owner` ({ accountId, autoSync, at }) is the global switch of whoever added the synced diagram.
 * @returns {{ matched: number, changed: number }}
 */
export function applyDiagramToAdf(adf, documentID, { diagramCode, mcSourceCode, updatedAt, mcUpdatedAt }, { auto = false, owner = null } = {}) {
  const next = mcUpdatedAt ? { diagramCode, mcSourceCode, mcUpdatedAt } : { diagramCode, mcSourceCode };
  let matched = 0;
  let changed = 0;
  const skips = (params) => auto && !isAutoSyncOn(params, owner && params.ownerAccountId === owner.accountId ? owner : null);

  const visit = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    const parameters = extensionTypes.has(node.type) ? node.attrs?.parameters : undefined;
    const guestParams = parameters?.guestParams;
    const macroParams = parameters?.macroParams;
    if (guestParams?.documentID === documentID) {
      matched += 1;
      if (!skips(guestParams) && differs(guestParams, next)) {
        Object.assign(guestParams, next, { updatedAt });
        changed += 1;
      }
    } else if (macroParams?.documentID?.value === documentID) {
      matched += 1;
      const current = {
        diagramCode: macroParams.diagramCode?.value,
        mcSourceCode: macroParams.mcSourceCode?.value,
        mcUpdatedAt: macroParams.mcUpdatedAt?.value,
      };
      const own = { autoSync: macroParams.autoSync?.value, autoSyncAt: macroParams.autoSyncAt?.value, ownerAccountId: macroParams.ownerAccountId?.value };
      if (!skips(own) && differs(current, next)) {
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
 * Writes the diagram's settings (size, caption, auto-sync) into the macro they were opened from:
 * the one whose localId is the frame's. Forge's frame localId can differ from the stored one
 * (ECO-1681), so with no match every macro of the same diagram gets them.
 * @returns {{ matched: number, changed: number }}
 */
export function applySettingsToAdf(adf, { localId, documentID }, settings) {
  const macros = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    const parameters = extensionTypes.has(node.type) ? node.attrs?.parameters : undefined;
    if (parameters?.guestParams || parameters?.macroParams) {
      macros.push(node);
    }
    for (const child of Array.isArray(node.content) ? node.content : []) {
      visit(child);
    }
  };
  visit(adf);

  const byLocalId = macros.filter(({ attrs }) => localId && (attrs.localId === localId || attrs.parameters.localId === localId));
  const diagramOf = ({ guestParams, macroParams }) => guestParams?.documentID ?? macroParams?.documentID?.value;
  const targets = byLocalId.length
    ? byLocalId
    : macros.filter(({ attrs }) => documentID && diagramOf(attrs.parameters) === documentID);

  let changed = 0;
  for (const { attrs } of targets) {
    const { guestParams, macroParams } = attrs.parameters;
    const stored = guestParams ?? Object.fromEntries(Object.keys(settings).map((key) => [key, macroParams[key]?.value]));
    if (!differs(stored, settings)) {
      continue;
    }
    changed += 1;
    if (guestParams) {
      Object.assign(guestParams, settings);
    }
    if (macroParams) {
      for (const [key, value] of Object.entries(settings)) {
        macroParams[key] = { value };
      }
    }
  }
  return { matched: targets.length, changed };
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
