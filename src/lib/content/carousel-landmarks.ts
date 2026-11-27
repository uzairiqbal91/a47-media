import type { CarouselEntityClassification } from '@/lib/content/carousel-entity-classifier'
import { carouselEntityKey, classifiedKind, properNounPhrases } from '@/lib/content/carousel-subject-requirement'

/**
 * ENG-2431 — words that make a named place a venue or a landmark, read when the classifier did not answer for it. Review: never
 * words that are as often a surname, a club or a city ("Stuart Hall", "Crystal Palace", "Fort Worth").
 */
const LANDMARK_WORD = /\b(stadium|arena|tower|museum|mosque|cathedral|theatre|theater|airport|circuit|burj)\b/i

/**
 * ENG-2431 (Andre, 27 Nov) — the real venues and landmarks a slide's words name ("Anfield", "Zayed Sports City Stadium"):
 * an AI photo-style picture of one reads as a real photo of it, so the slide's picture is drawn instead. Cities,
 * countries, districts and streets are not landmarks (A47 News names Dubai on most slides). The classifier's answer
 * first; a capitalised phrase with a venue word ("… Stadium", "Burj …") when it gave none, unless it called the phrase
 * a person or an organisation. PURE.
 */
export function landmarksNamedIn(text: string, classification: CarouselEntityClassification | undefined): string[] {
  const bare = (value: string) => carouselEntityKey(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const words = ` ${bare(text)} `
  const classified = classification?.status === 'classified' ? classification : undefined
  const named = (classified?.landmarks ?? []).filter((key) => bare(key) && words.includes(` ${bare(key)} `))
  const byWord = properNounPhrases(text).filter((phrase) => {
    if (!LANDMARK_WORD.test(phrase) || named.includes(carouselEntityKey(phrase))) return false
    const kind = classifiedKind(phrase, classified?.kinds)
    return kind === undefined || kind === 'place'
  })
  return [...named, ...byWord]
}
