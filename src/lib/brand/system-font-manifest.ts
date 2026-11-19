export type SystemFontCategory = 'sans' | 'condensed_sans' | 'serif' | 'display' | 'multilingual'

export interface SystemFontSeedFamily {
  family: string
  repoDirectory: string
  category: SystemFontCategory
  tags: string[]
}

// A deliberately small coverage library. Inclusion means "licensed candidate for visual
// matching", not "known exact match for a specific publisher".
export const SYSTEM_FONT_SEED_FAMILIES: SystemFontSeedFamily[] = [
  { family: 'Bebas Neue', repoDirectory: 'bebasneue', category: 'condensed_sans', tags: ['headline', 'uppercase', 'editorial-social'] },
  { family: 'Oswald', repoDirectory: 'oswald', category: 'condensed_sans', tags: ['headline', 'news'] },
  { family: 'Anton', repoDirectory: 'anton', category: 'condensed_sans', tags: ['headline', 'heavy'] },
  { family: 'Barlow Condensed', repoDirectory: 'barlowcondensed', category: 'condensed_sans', tags: ['headline', 'technical'] },
  { family: 'Roboto Condensed', repoDirectory: 'robotocondensed', category: 'condensed_sans', tags: ['headline', 'body'] },
  { family: 'Saira SemiCondensed', repoDirectory: 'sairasemicondensed', category: 'condensed_sans', tags: ['headline', 'accent', 'technical'] },
  { family: 'Inter', repoDirectory: 'inter', category: 'sans', tags: ['body', 'ui', 'grotesk'] },
  { family: 'Montserrat', repoDirectory: 'montserrat', category: 'sans', tags: ['headline', 'body', 'geometric'] },
  { family: 'Roboto', repoDirectory: 'roboto', category: 'sans', tags: ['body', 'humanist'] },
  { family: 'Open Sans', repoDirectory: 'opensans', category: 'sans', tags: ['body', 'humanist'] },
  { family: 'Archivo', repoDirectory: 'archivo', category: 'sans', tags: ['headline', 'body', 'grotesk'] },
  { family: 'Newsreader', repoDirectory: 'newsreader', category: 'serif', tags: ['editorial', 'headline', 'body'] },
  { family: 'Source Serif 4', repoDirectory: 'sourceserif4', category: 'serif', tags: ['editorial', 'body'] },
  { family: 'Libre Baskerville', repoDirectory: 'librebaskerville', category: 'serif', tags: ['editorial', 'headline'] },
  { family: 'Playfair Display', repoDirectory: 'playfairdisplay', category: 'serif', tags: ['editorial', 'display'] },
  // ENG-2147: the fonts in Fish's faceless-brand book (Low Light: Baskervville headings, Work Sans body).
  { family: 'Baskervville', repoDirectory: 'baskervville', category: 'serif', tags: ['editorial', 'headline'] },
  { family: 'Work Sans', repoDirectory: 'worksans', category: 'sans', tags: ['body', 'ui', 'grotesk'] },
  // ENG-2203: the rest of Fish's faceless brand kits (Proof & Crumb, Everflask, Hush Patch, Lick & Purr).
  { family: 'Bodoni Moda', repoDirectory: 'bodonimoda', category: 'serif', tags: ['editorial', 'display', 'headline'] },
  { family: 'Libre Franklin', repoDirectory: 'librefranklin', category: 'sans', tags: ['body', 'grotesk'] },
  { family: 'Bitter', repoDirectory: 'bitter', category: 'serif', tags: ['headline', 'body', 'slab'] },
  { family: 'Overpass', repoDirectory: 'overpass', category: 'sans', tags: ['body', 'ui', 'grotesk'] },
  { family: 'Outfit', repoDirectory: 'outfit', category: 'sans', tags: ['headline', 'geometric'] },
  { family: 'Nunito', repoDirectory: 'nunito', category: 'sans', tags: ['body', 'rounded'] },
]

export const GOOGLE_FONTS_REPOSITORY = 'https://github.com/google/fonts'
export const GOOGLE_FONTS_LICENSE = 'OFL-1.1'
