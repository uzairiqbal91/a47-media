/**
 * Shared font detection used by brand-kit auto-populate and template generation.
 */

export const KNOWN_FONTS = [
  'Inter', 'Montserrat', 'Playfair Display', 'Roboto', 'Poppins', 'Lato',
  'Open Sans', 'Raleway', 'Merriweather', 'Source Sans', 'Source Sans Pro',
  'DM Sans', 'DM Serif Display', 'Plus Jakarta Sans', 'Nunito', 'Nunito Sans',
  'Oswald', 'Bebas Neue', 'Work Sans', 'Barlow', 'Barlow Condensed',
  'Manrope', 'Space Grotesk', 'Outfit', 'Sora', 'Rubik', 'Lexend',
  'IBM Plex Sans', 'Archivo', 'Quicksand', 'Cabin', 'Mulish',
  'Noto Sans', 'PT Sans', 'Ubuntu', 'Fira Sans', 'Karla',
  'Josefin Sans', 'Comfortaa', 'Exo 2', 'Titillium Web',
  'Libre Baskerville', 'Crimson Text', 'Georgia', 'Lora',
  'Anton', 'Righteous', 'Passion One', 'Alfa Slab One',
  'Arial', 'Helvetica', 'Futura', 'Avenir', 'Gotham', 'Proxima Nova',
] as const

const FONT_FAMILY_PATTERN = /(?:font[- ]?family|typeface|font)[:\s]*["']?([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/gi

/**
 * Extract font names from an unstructured text blob (RAG context).
 * Returns a deduplicated list in discovery order.
 */
export function extractFontsFromText(text: string): string[] {
  if (!text) return []
  const found: string[] = []

  for (const font of KNOWN_FONTS) {
    if (text.includes(font) && !found.includes(font)) {
      found.push(font)
    }
  }

  // The pattern has the /g flag so exec() advances lastIndex across calls.
  // Use matchAll to avoid shared-state bugs.
  for (const match of text.matchAll(FONT_FAMILY_PATTERN)) {
    const name = match[1]?.trim()
    if (name && name.length > 2 && name.length < 40 && !found.includes(name)) {
      found.push(name)
    }
  }

  return found
}
