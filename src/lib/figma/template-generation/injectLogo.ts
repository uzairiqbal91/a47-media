import type { GeneratedTemplate } from './types'
import { validateAssetUrl } from './validateAssetUrl'

const LOGO_SIZE = 80
const LOGO_MARGIN = 40

function computeLogoPosition(position: string, w: number, h: number): { x: number; y: number } {
  let x = LOGO_MARGIN
  let y = h - LOGO_MARGIN - LOGO_SIZE
  if (position.includes('right')) x = w - LOGO_MARGIN - LOGO_SIZE
  else if (!position.includes('left')) x = Math.round((w - LOGO_SIZE) / 2)
  if (position.includes('top')) y = LOGO_MARGIN
  else if (!position.includes('bottom')) y = Math.round((h - LOGO_SIZE) / 2)
  return { x, y }
}

/**
 * Insert or update the brand logo layer on a generated template.
 * Refuses to inject a logoUrl that fails the SSRF allowlist (no-op in that
 * case — safer than silently accepting a poisoned URL).
 */
export function injectLogo(
  template: GeneratedTemplate,
  logoUrl: string,
  position: string = 'bottom-left',
): void {
  if (!validateAssetUrl(logoUrl)) return

  const { x, y } = computeLogoPosition(position, template.width, template.height)

  let found = false
  for (const layer of template.layers) {
    if (layer.type === 'decorative' && /logo/i.test(layer.name)) {
      layer.assetUrl = logoUrl
      layer.x = x
      layer.y = y
      layer.width = LOGO_SIZE
      layer.height = LOGO_SIZE
      found = true
    }
  }

  if (!found) {
    template.layers.push({
      name: 'Logo',
      type: 'decorative',
      x,
      y,
      width: LOGO_SIZE,
      height: LOGO_SIZE,
      opacity: 1,
      requiresInput: false,
      assetUrl: logoUrl,
    })
  }
}
