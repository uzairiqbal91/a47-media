/**
 * ENG-481 — which Brand Setup screen is open, carried in the URL.
 *
 * ─── One page, four screens, a `?screen=` param ───
 *
 * Brand Setup is one route. The overview is the page with no param; each focused screen is the
 * same page with `?screen=voice|rules|look|sound`. Same shape as onboarding's `?step=`
 * (`onboarding-step-param.ts`), and for the same reason: the editors call `router.refresh()`
 * after a save, and a screen held in component state would snap back to the overview on every
 * refresh. Held in the URL, it survives — and a link straight to one screen (ENG-477's
 * "No — fix their voice") is just a URL.
 *
 * An unknown value is the overview, never an error: a stale bookmark should land somewhere
 * readable rather than 404.
 */

export const BRAND_SCREEN_PARAM = 'screen'

export const BRAND_SCREENS = ['voice', 'rules', 'look', 'sound'] as const

export type BrandScreen = (typeof BRAND_SCREENS)[number]

export function isBrandScreen(value: string): value is BrandScreen {
  return (BRAND_SCREENS as readonly string[]).includes(value)
}

/** The screen a request asks for, or null for the overview. */
export function parseBrandScreen(raw: string | string[] | undefined): BrandScreen | null {
  const asked = typeof raw === 'string' ? raw : undefined
  return asked && isBrandScreen(asked) ? asked : null
}

/** `/w/{id}/brand`, or `/w/{id}/brand?screen={screen}`. The only place the shape is spelled. */
export function brandSetupHref(workspaceId: string, screen?: BrandScreen | null): string {
  const base = `/w/${workspaceId}/brand`
  return screen ? `${base}?${BRAND_SCREEN_PARAM}=${screen}` : base
}
