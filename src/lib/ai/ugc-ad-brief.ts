/**
 * Turns one readable product page into a UGC ad brief.
 * No credits. The Seedance paragraph is built by the locked prompt helper.
 * The planner prompt is assembled with the Seedance 2.5 guide the route passes in.
 */

import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { UGC_AD_DURATION_MAX, UGC_AD_DURATION_MIN, buildUgcAdPrompt, clampUgcDuration, type UgcAdPromptInput, type UgcAdSlice } from '@/lib/ai/ugc-ad-prompt'

export const UGC_SPOKEN_WORDS_PER_SECOND = 2.5
/** The planner aims for 2.5 words a second. Real lines run a little longer, so the cap is 3. */
const UGC_SPOKEN_WORD_CAP_PER_SECOND = 3

/** Clean front full-body cell on the 16:9 board. Labels stay outside this cell. */
export const FRONT_FULL_BODY_CROP = { x: 0, y: 0.58, width: 1 / 3, height: 0.34 } as const

export interface UgcCharacter {
  age: string
  skin: string
  hair: string
  mark: string
  accessory: string
  occupation: string
  personality: string
  outfit: string
  palette: [string, string, string, string, string]
  expressions: [string, string, string, string, string]
  note: string
}

export interface UgcAdBriefDraft {
  reason: string
  durationSec: number
  productName: string
  personName: string
  whyFilming: string
  tone: string
  personCard: string
  room: string
  slices: UgcAdSlice[]
  character: UgcCharacter
}

export interface UgcAdBrief extends UgcAdBriefDraft {
  prompt: string
  characterPrompt: string
}

const READ_FAILURES: Record<string, string> = {
  invalid_url: 'That link is not a normal web page.',
  blocked: 'That link cannot be opened from here.',
  social_host: 'Paste the product page, not a social post.',
  fetch_failed: 'That page could not be opened.',
  not_html: 'That link is not a readable page.',
  too_large: 'That page is too large to read.',
  batch_budget_spent: 'That page could not be read.',
  timeout: 'That page took too long to open.',
  empty_body: 'That page opened, but it had no text to read.',
  off_topic: 'That page could not be read.',
  judge_failed: 'That page could not be read.',
  fan_out_exceeded: 'That page could not be read.',
  unsupported_target: 'That link cannot be read as a product page.',
  empty_video: 'That link is a video with no words we can read.',
  safety_blocked: 'That page could not be read.',
  blocked_both_readers: 'That shop blocks our reader, and the backup reader could not open it either. Upload a product photo instead.',
  backup_read_unfinished: 'That shop blocks our reader, and the backup read did not finish in time. Try again in a minute.',
  barrier_page: 'That page showed a sign-in or robot check instead of the product.',
}

/** Reasons that only exist once the backup reader has been tried. */
const BACKUP_READER_REASONS = new Set(['blocked_both_readers', 'backup_read_unfinished'])

/** ENG-1188 — the same two outcomes when the direct read timed out rather than being walled off. */
const AFTER_TIMEOUT: Record<string, string> = {
  blocked_both_readers: 'That page took too long to open, and the backup reader could not open it either. Upload a product photo instead.',
  backup_read_unfinished: 'That page took too long to open, and the backup read did not finish in time. Upload a product photo instead.',
}

/**
 * The sentence for a product link that could not be read. `directReason` is the reader's
 * `OperatorReadFailure.directReason`: present only when the backup reader was tried after the
 * direct read failed. ENG-1188 — then the sentence must not claim nothing else was tried.
 */
export function ugcReadFailureMessage(reason: string, directReason?: string): string {
  const lead = (directReason === 'timeout' ? AFTER_TIMEOUT[reason] : undefined)
    ?? READ_FAILURES[reason]
    ?? 'That page could not be read.'
  if (directReason === undefined && !BACKUP_READER_REASONS.has(reason)) {
    return `${lead} Nothing else was searched, and nothing was charged.`
  }
  const tried = BACKUP_READER_REASONS.has(reason) ? '' : ' Our backup reader was tried too.'
  return `${lead}${tried} Nothing was charged.`
}

export function spokenWordBudget(durationSec: number): number {
  return Math.ceil(clampUgcDuration(durationSec) * UGC_SPOKEN_WORD_CAP_PER_SECOND) + 4
}

export function ugcBriefSystemPrompt(seedanceSystemPrompt: string): string {
  return `${seedanceSystemPrompt}

## THIS JOB
Ignore the instruction above that says to return only a video prompt. This job returns JSON the app turns into that prompt.
Use only the product page text in the user message. Do not invent a second product and do not assume facts the page does not support.
Pick one reason the page supports: it saves time, it removes a pain, or another reason that is actually on the page.
Write one ${UGC_AD_DURATION_MIN}–${UGC_AD_DURATION_MAX} second phone UGC story: the pain, then this person using the product. One camera move per time slice. About ${UGC_SPOKEN_WORDS_PER_SECOND} spoken words per second. Hard cap: the spoken lines together may have at most durationSec × ${UGC_SPOKEN_WORD_CAP_PER_SECOND} + 4 words. A 12 second clip may have at most ${spokenWordBudget(12)} spoken words. Shorten the lines to fit. Do not raise durationSec to make room.
The person is not a named celebrity. Outfit comes from how they would use this product.

Return one JSON object and nothing else:
{
  "reason": "one sentence",
  "durationSec": 12,
  "productName": "name from the page",
  "personName": "first name",
  "whyFilming": "why they started the phone video",
  "tone": "how the clip feels",
  "personCard": "age, clothes, one visible detail",
  "room": "the room and the light",
  "slices": [
    { "startSec": 0, "endSec": 4, "camera": "one camera move", "action": "what they do", "line": "what they say", "emotion": "rushed", "tone": "flat", "pace": "quick" }
  ],
  "character": {
    "age": "32",
    "skin": "description",
    "hair": "description",
    "mark": "one distinguishing mark",
    "accessory": "one accessory",
    "occupation": "job",
    "personality": "short",
    "outfit": "what they wear while using the product",
    "palette": ["five colors"],
    "expressions": ["Neutral", "Soft smile", "third", "fourth", "fifth"],
    "note": "the pain, in their words"
  }
}
Slices must start at 0, meet with no gaps, and end at durationSec. The first two expressions are exactly Neutral and Soft smile.`
}

export function ugcBriefUserPrompt(page: { title: string; excerpt: string }): string {
  return `Product page title: ${page.title.trim() || 'Untitled page'}

Page text:
${page.excerpt.trim()}`
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function fiveColors(value: unknown): UgcCharacter['palette'] | null {
  if (!Array.isArray(value)) return null
  const colors = value.map(text).filter(Boolean)
  if (colors.length !== 5) return null
  return [colors[0], colors[1], colors[2], colors[3], colors[4]]
}

function fiveExpressions(value: unknown): UgcCharacter['expressions'] | null {
  if (!Array.isArray(value)) return null
  const rest = value.map(text).filter(item => item && !/^neutral$/i.test(item) && !/^soft smile$/i.test(item))
  if (rest.length < 3) return null
  return ['Neutral', 'Soft smile', rest[0], rest[1], rest[2]]
}

function slicesFrom(value: unknown, durationSec: number): UgcAdSlice[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 4) return null
  const slices: UgcAdSlice[] = []
  let cursor = 0
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null
    const row = entry as Record<string, unknown>
    const startSec = Math.round(Number(row.startSec))
    const endSec = Math.round(Number(row.endSec))
    const line = text(row.line)
    const camera = text(row.camera)
    if (startSec !== cursor || endSec <= startSec || endSec > durationSec || !line || !camera) return null
    slices.push({
      startSec,
      endSec,
      camera,
      action: text(row.action),
      line,
      emotion: text(row.emotion) || 'plain',
      tone: text(row.tone) || 'natural',
      pace: text(row.pace) || 'natural',
    })
    cursor = endSec
  }
  if (cursor !== durationSec) return null
  return slices
}

function spokenWords(slices: UgcAdSlice[]): number {
  return slices.reduce((sum, slice) => sum + slice.line.split(' ').length, 0)
}

function characterFrom(value: unknown, reason: string): UgcCharacter | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const palette = fiveColors(row.palette)
  const expressions = fiveExpressions(row.expressions)
  const outfit = text(row.outfit)
  const age = text(row.age)
  const skin = text(row.skin)
  const hair = text(row.hair)
  const mark = text(row.mark)
  const accessory = text(row.accessory)
  const occupation = text(row.occupation)
  const personality = text(row.personality)
  if (!palette || !expressions || !outfit || !age || !skin || !hair || !mark || !accessory || !occupation || !personality) return null
  return {
    age,
    skin,
    hair,
    mark,
    accessory,
    occupation,
    personality,
    outfit,
    palette,
    expressions,
    note: text(row.note) || reason,
  }
}

function clipField(value: string, max: number): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return clean.slice(0, max).trim()
}

function characterSheetText(
  draft: UgcAdBriefDraft,
  caps: { skin: number; hair: number; outfit: number; note: number; mark: number; accessory: number },
): string {
  const { character, personName, productName } = draft
  const name = personName || 'the person'
  return [
    'Character sheet. One fictional person. Not a named celebrity.',
    `Identity: ${name}, age ${character.age}, ${character.occupation}, ${character.personality}.`,
    `Same face, skin (${clipField(character.skin, caps.skin)}), hair (${clipField(character.hair, caps.hair)}) in every panel. Mark: ${clipField(character.mark, caps.mark)}. Accessory: ${clipField(character.accessory, caps.accessory)}.`,
    'The left full-body panel is a clean unlabeled front view with empty margin around the body. No labels, swatches, or grid lines inside that left panel.',
    `Outfit while using ${productName}: ${clipField(character.outfit, caps.outfit)}.`,
    `Colors: ${character.palette.join(', ')}. Expressions: ${character.expressions.join(', ')}.`,
    `Note: ${clipField(character.note, caps.note)}`,
  ].join(' ')
}

export function buildCharacterSheetPrompt(draft: UgcAdBriefDraft): string {
  const caps = { skin: 80, hair: 80, outfit: 80, note: 80, mark: 60, accessory: 60 }
  let prompt = characterSheetText(draft, caps)
  while (prompt.length > MAX_PROMPT_LENGTH) {
    const next = {
      skin: Math.max(8, Math.floor(caps.skin * 0.6)),
      hair: Math.max(8, Math.floor(caps.hair * 0.6)),
      outfit: Math.max(8, Math.floor(caps.outfit * 0.6)),
      note: Math.max(8, Math.floor(caps.note * 0.6)),
      mark: Math.max(8, Math.floor(caps.mark * 0.6)),
      accessory: Math.max(8, Math.floor(caps.accessory * 0.6)),
    }
    const shrunk = next.skin < caps.skin || next.hair < caps.hair || next.outfit < caps.outfit
      || next.note < caps.note || next.mark < caps.mark || next.accessory < caps.accessory
    if (!shrunk) break
    caps.skin = next.skin
    caps.hair = next.hair
    caps.outfit = next.outfit
    caps.note = next.note
    caps.mark = next.mark
    caps.accessory = next.accessory
    prompt = characterSheetText(draft, caps)
  }
  return prompt
}

function briefFromRecord(row: Record<string, unknown>): UgcAdBrief | null {
  const reason = text(row.reason)
  const productName = text(row.productName)
  const personName = text(row.personName)
  if (!reason || !productName || !personName) return null
  const durationSec = clampUgcDuration(Number(row.durationSec))
  const slices = slicesFrom(row.slices, durationSec)
  const character = characterFrom(row.character, reason)
  if (!slices || !character || spokenWords(slices) > spokenWordBudget(durationSec)) return null
  const draft: UgcAdBriefDraft = {
    reason,
    durationSec,
    productName,
    personName,
    whyFilming: text(row.whyFilming) || reason,
    tone: text(row.tone) || 'Plain-spoken, talking to a friend',
    personCard: text(row.personCard) || `${character.age}, ${character.outfit}, ${character.mark}`,
    room: text(row.room),
    slices,
    character,
  }
  return { ...draft, prompt: promptFromDraft(draft), characterPrompt: buildCharacterSheetPrompt(draft) }
}

export function promptFromDraft(draft: UgcAdBriefDraft): string {
  const input: UgcAdPromptInput = {
    durationSec: draft.durationSec,
    personName: draft.personName,
    whyFilming: draft.whyFilming,
    tone: draft.tone,
    personCard: draft.personCard,
    room: draft.room,
    productName: draft.productName,
    slices: draft.slices,
  }
  return buildUgcAdPrompt(input)
}

function jsonRecords(raw: string): Record<string, unknown>[] {
  if (typeof raw !== 'string') return []
  const textBody = raw.trim()
  const candidates = [textBody]
  const fenced = textBody.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenced?.[1]) candidates.push(fenced[1].trim())
  const start = textBody.indexOf('{')
  const end = textBody.lastIndexOf('}')
  if (start >= 0 && end > start) candidates.push(textBody.slice(start, end + 1))
  const records: Record<string, unknown>[] = []
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      records.push(parsed as Record<string, unknown>)
    } catch {
      // try the next candidate
    }
  }
  return records
}

function wordCapReason(row: Record<string, unknown>): string | null {
  const reason = text(row.reason)
  const productName = text(row.productName)
  const personName = text(row.personName)
  if (!reason || !productName || !personName) return null
  const durationSec = clampUgcDuration(Number(row.durationSec))
  const slices = slicesFrom(row.slices, durationSec)
  const character = characterFrom(row.character, reason)
  if (!slices || !character) return null
  const words = spokenWords(slices)
  const budget = spokenWordBudget(durationSec)
  if (words <= budget) return null
  return `The spoken lines have ${words} words. A ${durationSec} second clip can have at most ${budget}. Shorten the lines. Do not make the clip longer.`
}

export function parseUgcAdBrief(raw: string): UgcAdBrief | null {
  for (const row of jsonRecords(raw)) {
    const brief = briefFromRecord(row)
    if (brief) return brief
  }
  return null
}

/** Why a finished reply cannot become a script. Empty when the reply parses. */
export function ugcBriefRejectionReason(raw: string): string {
  if (parseUgcAdBrief(raw)) return ''
  for (const row of jsonRecords(raw)) {
    const wordCap = wordCapReason(row)
    if (wordCap) return wordCap
  }
  if (jsonRecords(raw).length === 0) return 'It was not one JSON object.'
  return 'It did not match the script shape. Slices must start at 0, meet with no gaps, and end at durationSec. Spoken lines must stay within the word cap. The character needs five colors and five expressions, starting with Neutral and Soft smile.'
}

export function ugcBriefRepairUserPrompt(
  page: { title: string; excerpt: string },
  rejected: string,
  reason: string,
): string {
  return `${ugcBriefUserPrompt(page)}

The last JSON was rejected: ${reason}
Fix that and return one JSON object and nothing else.

Rejected JSON:
${rejected.trim().slice(0, 4000)}`
}

export function ugcVideoRequest(input: {
  prompt: string
  durationSec: number
  characterUrl: string
  productUrl: string
  audioUrl?: string
  draft: boolean
}) {
  const references: Array<{ type: 'image' | 'audio'; url: string; role: 'reference_image' | 'reference_audio'; fileName: string }> = [
    { type: 'image', url: input.characterUrl, role: 'reference_image', fileName: 'character.png' },
    { type: 'image', url: input.productUrl, role: 'reference_image', fileName: 'product.png' },
  ]
  if (input.audioUrl) {
    references.push({ type: 'audio', url: input.audioUrl, role: 'reference_audio', fileName: 'voice.mp3' })
  }
  return {
    prompt: input.prompt,
    model: 'seedance-2-5' as const,
    ...(input.draft ? { draftPreview: true as const } : {}),
    options: {
      ratio: '9:16' as const,
      duration: clampUgcDuration(input.durationSec),
      resolution: input.draft ? '480p' as const : '720p' as const,
      quantity: 1,
      generateAudio: !input.audioUrl,
      references,
    },
  }
}
