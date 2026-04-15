/**
 * Asset URL validation for AI-generated template layers.
 *
 * The LLM receives user-controlled brand context and returns layer objects that
 * get persisted verbatim. An attacker who poisons their own brand docs could
 * coax the model into emitting `javascript:` or attacker-controlled URLs.
 * Everything that flows into `figma_template_layers.asset_url` must go through
 * this guard.
 */

import { isAllowedImageHost } from '@/lib/ai/ai-image-models'

/**
 * Returns true if the URL is an https:// URL hosted on an allowed CDN
 * (BytePlus family or project Supabase bucket). Returns false for anything
 * else — including null, data:, javascript:, http:, and unknown hosts.
 */
export function validateAssetUrl(url: string | undefined | null): boolean {
  if (!url || typeof url !== 'string') return false
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    return isAllowedImageHost(url)
  } catch {
    return false
  }
}

/**
 * Strip an unsafe assetUrl from a mutable layer object. Returns true if the
 * layer's assetUrl was cleared.
 */
export function scrubLayerAssetUrl(layer: { assetUrl?: string | null }): boolean {
  if (layer.assetUrl && !validateAssetUrl(layer.assetUrl)) {
    layer.assetUrl = undefined
    return true
  }
  return false
}
