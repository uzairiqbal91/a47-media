import type { VisualIdentity } from './visual-identity'
import type { WebsiteBrandSignal } from './website'

/**
 * ENG-477 — learn a client's look from their WEBSITE, not only from their Instagram.
 *
 * ─── The gap this closes ───
 *
 * Andre, from the Torchlight AI run-through: *"the AI should in fact be learning about the visual
 * identity and visual look of the client based on the website or the Instagram account."*
 *
 * It was only ever learning it from Instagram. `store-visual-identity.ts` runs the vision pass over
 * MIRRORED IMAGES and returns early on `assets.length === 0`, so a website scrape stored its
 * colours and typefaces under `website_signal` and stopped there — no `palette`, no `typography`,
 * nothing the guideline seeder or the image branding could read.
 *
 * Measured on prod 2026-09-01, that is not theoretical. Of 14 brand kits with a `visual_identity`,
 * **four had only `website_signal`** and no derived identity at all: A47 News AI Socials, two Daman
 * test workspaces, and `test xxxx`. Those same four are the population that crashed the editorial
 * guideline on `palette.length`.
 *
 * ─── What a website can HONESTLY tell you, and what it cannot ───
 *
 * A CSS scrape genuinely knows two things: the colours the brand declares, and the typefaces it
 * loads. Those become `palette` and `typography`.
 *
 * It knows nothing whatsoever about `composition`, `mood`, `photography_style` or recurring
 * `subjects` — those come from looking at pictures. So they stay **empty**, and this module will
 * not guess at them. Inventing "confident, modern, minimal" from a stylesheet is the same failure
 * as inventing a finding for the progress panel: plausible, unfalsifiable, and wrong often enough
 * to matter, in a document that then steers every image the client is shown.
 *
 * ─── Images win where they exist ───
 *
 * `mergeVisualIdentity` fills only what is absent. A client with both sources keeps the vision
 * pass's richer reading and gains nothing worse from the website; a client with only a website gets
 * the half a website can support instead of nothing at all.
 */

/** A hex colour, lowercased, as the vision pass's own sanitiser defines one. */
const HEX = /^#[0-9a-f]{6}$/

/**
 * The visual identity a website supports — palette and typefaces, and nothing invented.
 *
 * Returns null when the scrape found neither colours nor fonts: an identity of six empty fields is
 * not better than no identity, and writing one would make "we have read their look" true in the
 * database and false in fact.
 */
export function visualIdentityFromWebsite(
  signal: WebsiteBrandSignal,
): Pick<VisualIdentity, 'palette' | 'typography'> | null {
  const palette = (signal.colors ?? [])
    .map((c) => (typeof c === 'string' ? c.trim().toLowerCase() : ''))
    .filter((c) => HEX.test(c))
    // Same cap as the vision pass, so one source cannot produce a palette the other never could.
    .slice(0, 8)

  const fonts = (signal.fonts ?? [])
    .map((f) => (typeof f === 'string' ? f.trim() : ''))
    .filter(Boolean)
    .slice(0, 4)

  if (palette.length === 0 && fonts.length === 0) return null

  return {
    palette,
    // A sentence, because that is what the field holds everywhere else — the seeder renders it as
    // prose. Named as declared-on-the-site so a reader knows how much weight it carries.
    typography: fonts.length > 0 ? `Declared on their site: ${fonts.join(', ')}.` : '',
  }
}

/**
 * Fill the gaps in an existing identity from the website, without overwriting anything real.
 *
 * The direction is deliberate and one-way. A vision pass has looked at the brand's actual pictures;
 * a stylesheet has not. So an existing non-empty value always wins, and this only ever supplies
 * what is missing — which for the four website-only kits is everything, and for a client with both
 * sources is nothing.
 */
export function mergeWebsiteIntoIdentity(
  existing: Partial<VisualIdentity> | null | undefined,
  fromWebsite: Pick<VisualIdentity, 'palette' | 'typography'> | null,
): Partial<VisualIdentity> {
  const base = existing ?? {}
  if (!fromWebsite) return base

  const hasPalette = Array.isArray(base.palette) && base.palette.length > 0
  const hasTypography = typeof base.typography === 'string' && base.typography.trim().length > 0

  return {
    ...base,
    ...(hasPalette ? {} : { palette: fromWebsite.palette }),
    ...(hasTypography || !fromWebsite.typography ? {} : { typography: fromWebsite.typography }),
  }
}
