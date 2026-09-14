import {
  readStoryboardField,
  writeStoryboardField,
} from '@/lib/content/slop/seam-fields'

/**
 * Local rewrite of interrogative infographic copy (ENG-636).
 *
 * Not the text-seam constraint enforcement loop. That loop stays off `graphic-storyboard`.
 * This helper only rewrites reader-facing section titles and body lines after the storyboard
 * JSON exists, when confirmed `forbidBodyQuestions` is on.
 */

const WH_OPENER = 'what|which|where|who|whom|whose|why|when|how'
const AUX = 'will|do|does|did|can|could|should|would'
const COPY_LEAVES = new Set(['headline', 'body_text', 'section_name', 'body', 'text'])

export function shouldSanitizeGraphicQuestions(resolved: {
  provenance: string
  constraints: { forbidBodyQuestions: boolean }
}): boolean {
  return resolved.provenance === 'confirmed' && resolved.constraints.forbidBodyQuestions
}

export function isInterrogativeCopy(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (/[?¿]/.test(trimmed)) return true
  return new RegExp(`^(?:${WH_OPENER})\\b`, 'i').test(expandWhContractions(trimmed))
}

export function rewriteInterrogativeCopy(text: string): string {
  const parts = splitCopyUnits(text)
  return parts.map((part) => rewriteOneUnit(part)).join(' ').replace(/\s+/g, ' ').trim()
}

export function sanitizeGraphicStoryboardQuestions(
  graphicStructure: unknown,
  enabled: boolean,
): unknown {
  if (!enabled) return graphicStructure
  const fields = readStoryboardField(graphicStructure)
  let next = graphicStructure
  for (const field of fields) {
    const leaf = field.path[field.path.length - 1]
    if (!leaf || !COPY_LEAVES.has(leaf)) continue
    const rewritten = rewriteInterrogativeCopy(field.value)
    if (rewritten !== field.value) {
      next = writeStoryboardField(next, field.path, rewritten)
    }
  }
  return next
}

function splitCopyUnits(text: string): string[] {
  const parts = text
    .split(/(?<=[.?!,;])\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
  return parts.length > 0 ? parts : [text]
}

function expandWhContractions(text: string): string {
  return text
    .replace(/\b(What|Where|Who|How|When|Why|Which)'s\b/g, '$1 is')
    .replace(/\b(what|where|who|how|when|why|which)'s\b/g, '$1 is')
}

function rewriteOneUnit(raw: string): string {
  const hadQuestionMark = /[?¿]/.test(raw)
  let s = expandWhContractions(raw.trim()).replace(/[?¿]+/gu, '').trim()
  if (!s) return ''
  const periodIfQuestion = (value: string) =>
    hadQuestionMark && !/[.]$/.test(value) ? `${value}.` : value

  const howAdjAux = s.match(
    new RegExp(`^how\\s+(\\w+)\\s+(${AUX})\\s+(.+)$`, 'i'),
  )
  if (howAdjAux) {
    const adj = howAdjAux[1] ?? ''
    const aux = howAdjAux[2] ?? ''
    const rest = howAdjAux[3] ?? ''
    const split = rest.match(/^(.+)\s+(\S+)$/)
    if (split?.[1] && split[2]) {
      return periodIfQuestion(
        capitalize(`${split[1]} ${aux.toLowerCase()} ${split[2]} ${adj.toLowerCase()}`),
      )
    }
  }

  const whatNounAux = s.match(
    new RegExp(`^(?:what|which)\\s+(\\w+)\\s+(${AUX})\\s+(.+)$`, 'i'),
  )
  if (whatNounAux) {
    const noun = whatNounAux[1] ?? ''
    const aux = whatNounAux[2] ?? ''
    const rest = whatNounAux[3] ?? ''
    const split = rest.match(/^(\S+)\s+(.+)$/)
    if (split?.[1] && split[2]) {
      return periodIfQuestion(
        capitalize(`${split[1]} ${aux.toLowerCase()} ${split[2]} ${noun.toLowerCase()}`),
      )
    }
  }

  if (hadQuestionMark) {
    const yesNo = s.match(
      /^(is|are|was|were|do|does|did|can|could|should|would|will)\s+(\S+)\s+(.+)$/i,
    )
    if (yesNo?.[1] && yesNo[2] && yesNo[3]) {
      return periodIfQuestion(capitalize(`${yesNo[2]} ${yesNo[1].toLowerCase()} ${yesNo[3]}`))
    }
  }

  const dropped = s.replace(
    new RegExp(`^(?:${WH_OPENER})(?:\\s+is|\\s+are)?\\s+`, 'i'),
    '',
  )
  if (dropped !== s && dropped.length > 0) return periodIfQuestion(capitalize(dropped))
  return periodIfQuestion(capitalize(s))
}

function capitalize(text: string): string {
  if (!text) return text
  return text.charAt(0).toUpperCase() + text.slice(1)
}
