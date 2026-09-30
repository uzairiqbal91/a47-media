import { createDataFromCatalogEntry, findCatalogEntry } from '@/components/power-studio/power-studio-catalog'
import { createPowerNodeData, type PowerNodeKind } from '@/components/power-studio/power-studio-graph'
import type { PowerGraphState } from '@/lib/power-studio/graph-state'

export function catalogNode(
  catalogId: string,
  id: string,
  position: { x: number; y: number },
  patch?: Partial<ReturnType<typeof createPowerNodeData>>,
): PowerGraphState['nodes'][number] {
  const entry = findCatalogEntry(catalogId)
  if (!entry) {
    const kind: PowerNodeKind = 'prompt'
    return {
      id,
      type: kind,
      position,
      data: { ...createPowerNodeData(kind), ...patch, kind },
    }
  }
  const data = { ...createDataFromCatalogEntry(entry), ...patch, kind: entry.boxKind }
  return { id, type: entry.boxKind, position, data }
}
