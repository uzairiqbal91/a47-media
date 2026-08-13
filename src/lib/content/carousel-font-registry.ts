import { readFile } from 'node:fs/promises'
import path from 'node:path'

export type CarouselFontRole = 'heading' | 'body' | 'body_bold' | 'accent'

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
  if (category === 'serif') return 'Newsreader'
  if (category === 'body_sans') return 'Montserrat'
  if (category === 'condensed_sans') return 'Bebas Neue'
  return 'Saira SemiCondensed'
}
