/**
 * Editable AI-reference export is a shipped feature, so it is ON everywhere by default — local,
 * preview and production behave the same.
 *
 * It began as a trial gated to named workspaces, and the gate defaulted to OFF on any deployed
 * environment. That made every live deployment refuse the feature until someone remembered to fill
 * `AI_REFERENCE_EDITABLE_EXPORT_WORKSPACE_IDS` in, with the same carousel working locally and
 * failing on staging and production for no reason the operator could see.
 *
 * The allow-list still works: set it and the feature is limited to exactly those workspaces. Empty
 * or unset now means "every workspace", not "nobody".
 */
export function carouselEditableExportPreparationEnabled(workspaceId: string): boolean {
  const configured = process.env.AI_REFERENCE_EDITABLE_EXPORT_WORKSPACE_IDS
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (configured && configured.length > 0) return configured.includes(workspaceId)
  return true
}
