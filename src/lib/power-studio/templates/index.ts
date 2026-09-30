import type { PowerGraphState } from '@/lib/power-studio/graph-state'
import {
  UGC_AD_GRAPH_STATE,
  UGC_AD_TEMPLATE_ID,
  UGC_AD_TEMPLATE_NAME,
} from '@/lib/power-studio/templates/ugc-ad'
import {
  PRODUCT_HERO_GRAPH_STATE,
  PRODUCT_HERO_TEMPLATE_ID,
  PRODUCT_HERO_TEMPLATE_NAME,
} from '@/lib/power-studio/templates/product-hero'
import {
  EXTEND_TEMPLATE_ID,
  EXTEND_TEMPLATE_NAME,
  extendBoardGraph,
} from '@/lib/power-studio/extend-graph'

export type PowerStudioTemplateId =
  | typeof UGC_AD_TEMPLATE_ID
  | typeof PRODUCT_HERO_TEMPLATE_ID
  | typeof EXTEND_TEMPLATE_ID

export type PowerStudioTemplateSeed = {
  id: PowerStudioTemplateId
  name: string
  graphState: PowerGraphState
}

const TEMPLATES: Record<string, PowerStudioTemplateSeed> = {
  [UGC_AD_TEMPLATE_ID]: {
    id: UGC_AD_TEMPLATE_ID,
    name: UGC_AD_TEMPLATE_NAME,
    graphState: UGC_AD_GRAPH_STATE,
  },
  [PRODUCT_HERO_TEMPLATE_ID]: {
    id: PRODUCT_HERO_TEMPLATE_ID,
    name: PRODUCT_HERO_TEMPLATE_NAME,
    graphState: PRODUCT_HERO_GRAPH_STATE,
  },
  [EXTEND_TEMPLATE_ID]: {
    id: EXTEND_TEMPLATE_ID,
    name: EXTEND_TEMPLATE_NAME,
    graphState: extendBoardGraph(),
  },
}

export function resolvePowerStudioTemplate(templateId: string): PowerStudioTemplateSeed | null {
  const id = templateId.trim()
  if (!id) return null
  return TEMPLATES[id] ?? null
}

export {
  UGC_AD_TEMPLATE_ID,
  UGC_AD_TEMPLATE_NAME,
  UGC_AD_GRAPH_STATE,
  buildUgcAdGraphState,
  createProjectFromUgcSnapshot,
} from './ugc-ad'

export {
  PRODUCT_HERO_TEMPLATE_ID,
  PRODUCT_HERO_TEMPLATE_NAME,
  PRODUCT_HERO_GRAPH_STATE,
  buildProductHeroGraphState,
  createProjectFromProductHeroSnapshot,
} from './product-hero'

export { EXTEND_TEMPLATE_ID, EXTEND_TEMPLATE_NAME } from '@/lib/power-studio/extend-graph'
