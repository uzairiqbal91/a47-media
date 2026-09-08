import { readFile } from 'node:fs/promises'
import path from 'node:path'

export type CarouselFontRole = 'heading' | 'body' | 'body_bold' | 'accent'

/**
 * The house SERIF, as a STATIC instance — the one declaration both renderers read (ENG-535).
 *
 * Two things make this a shared constant rather than a literal in whichever file needed it:
 *
 *  1. `scripts/build-fraunces-static.py` builds the TTF, `scripts/generate-overlay-fonts.ts` embeds
 *     it, and `carousel-satori-fonts.ts` registers it. Three files, one face; a private copy in any
 *     of them is a rename away from silently falling back to Montserrat.
 *  2. `family` is deliberately NOT `'Fraunces'`. The overlay font cache is process-wide and dedupes
 *     by name+weight, and Fluid compute runs several workspaces' renders in one process — so a
 *     workspace-uploaded face named "Fraunces" and this bundled one would win over each other
 *     depending only on which rendered first. An internal name cannot collide with a client upload.
 */
export const FRAUNCES_SERIF_FACE = {
  /** The name registered in the shared satori cache. Never a name a client could upload. */
  family: 'Fraunces-A47-Bold',
  /** Human-facing family, for the HTML/@font-face path and for reporting which face typeset. */
  displayFamily: 'Fraunces',
  file: 'Fraunces-Bold.ttf',
  weight: 700,
  /** The symbol `generate-overlay-fonts.ts` emits into `src/lib/content/fonts/fraunces-data.ts`. */
  exportName: 'FRAUNCES_700_GZIP_B64',
} as const

interface ApprovedCarouselFont {
  family: string
  file: string
  weight: number
  variable?: boolean
  aliases: string[]
}

const APPROVED_CAROUSEL_FONTS: Record<CarouselFontRole, ApprovedCarouselFont[]> = {
  heading: [
    {
      family: 'Newsreader',
      file: 'Newsreader-Variable.ttf',
      weight: 700,
      variable: true,
      aliases: ['Newsreader'],
    },
    {
      family: 'Bebas Neue',
      file: 'BebasNeue-Regular.ttf',
      weight: 400,
      aliases: ['BebasNeue-Regular', 'Bebas Neue'],
    },
    {
      family: 'Saira SemiCondensed',
      file: 'SairaSemiCondensed-ExtraBold.ttf',
      weight: 800,
      aliases: ['Saira SemiCondensed', 'SairaSemiCondensed-ExtraBold'],
    },
    {
      family: 'Montserrat',
      file: 'Montserrat-Bold.ttf',
      weight: 700,
      aliases: ['Montserrat', 'Montserrat-Bold'],
    },
    {
      // ENG-535: the static Fraunces, so a workspace that names it resolves a real face here too.
      // APPENDED, never inserted — `DEFAULT_INDEX.heading` is a POSITION (2 = Saira SemiCondensed),
      // so adding a face above it would silently change the default heading of every carousel that
      // does not name one.
      family: FRAUNCES_SERIF_FACE.displayFamily,
      file: FRAUNCES_SERIF_FACE.file,
      weight: FRAUNCES_SERIF_FACE.weight,
      aliases: ['fraunces', 'Fraunces-Bold'],
    },
  ],
  body: [
    {
      family: 'Montserrat',
      file: 'Montserrat-Medium.ttf',
      weight: 500,
      aliases: ['Montserrat', 'Montserrat-Medium'],
    },
  ],
  body_bold: [
    {
      family: 'Montserrat',
      file: 'Montserrat-Bold.ttf',
      weight: 700,
      aliases: ['Montserrat', 'Montserrat-Bold'],
    },
  ],
  accent: [
    {
      family: 'Saira SemiCondensed',
      file: 'SairaSemiCondensed-Bold.ttf',
      weight: 700,
      aliases: ['Saira SemiCondensed', 'SairaSemiCondensed-Bold'],
    },
    {
      family: 'Montserrat',
      file: 'Montserrat-SemiBold.ttf',
      weight: 600,
      aliases: ['Montserrat', 'Montserrat-SemiBold'],
    },
  ],
}

const DEFAULT_INDEX: Record<CarouselFontRole, number> = {
  heading: 2,
  body: 0,
  body_bold: 0,
  accent: 0,
}

function normalizeFontName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function resolveApprovedCarouselFont(
  requestedFont: string,
  role: CarouselFontRole,
): ApprovedCarouselFont & { matched: boolean } {
  const requested = normalizeFontName(requestedFont)
  const approved = APPROVED_CAROUSEL_FONTS[role]
  const match = approved.find((candidate) =>
    candidate.aliases.some((alias) => requested.includes(normalizeFontName(alias))),
  )
  return { ...(match ?? approved[DEFAULT_INDEX[role]]), matched: Boolean(match) }
}

export async function loadApprovedCarouselFont(
  requestedFont: string,
  role: CarouselFontRole,
): Promise<{
  family: string
  file: string
  weight: number
  variable: boolean
  matched: boolean
  dataUrl: string
}> {
  const resolved = resolveApprovedCarouselFont(requestedFont, role)
  const font = await readFile(path.join(process.cwd(), 'public/fonts/carousel', resolved.file))
  return {
    ...resolved,
    variable: Boolean(resolved.variable),
    dataUrl: `data:font/ttf;base64,${font.toString('base64')}`,
  }
}

export function headingFontRequestForCategory(
  category: 'body_sans' | 'condensed_sans' | 'heavy_sans' | 'serif',
): string {
  // Newsreader, still: this is the HTML/@font-face path, and a browser loads a variable font
  // perfectly well. Only satori cannot (`fvar` throws), which is why `carouselFamilyFor('serif')`
  // — the SATORI resolver — is the one ENG-535 pointed at the static Fraunces instead.
  if (category === 'serif') return 'Newsreader'
  if (category === 'body_sans') return 'Montserrat'
  if (category === 'condensed_sans') return 'Bebas Neue'
  return 'Saira SemiCondensed'
}
