export function carouselEditableExportPreparationEnabled(workspaceId: string): boolean {
  const configured = process.env.AI_REFERENCE_EDITABLE_EXPORT_WORKSPACE_IDS
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (configured && configured.length > 0) return configured.includes(workspaceId)
  return process.env.NODE_ENV !== 'production'
}
