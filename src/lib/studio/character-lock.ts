/**
 * ENG-1190 — the Character lock block: one GPT Image 2.5 Flare picture of a made-up character, drawn
 * from the front, side and back plus two face close-ups. The user answers a few questions (kind,
 * style, then 2–3 about that kind) and the block writes its own prompt. The sheet then goes into
 * Cyber casting (ENG-1166). Pure and browser-safe.
 */

export const CHARACTER_LOCK_MODEL = 'gpt-image-2.5-flare'
export const CHARACTER_LOCK_QUALITY = 'medium'
/** Wide, so three full-body views and two close-ups fit side by side. */
export const CHARACTER_LOCK_SIZE = '16:9'
/** Two takes per Run; the user keeps one, and only that one goes on to Cyber casting. */
export const CHARACTER_LOCK_TAKES = 2

export type Choice = { value: string; label: string; icon?: string }

export type CharacterType = 'human' | 'animal' | 'creature' | 'custom'

export const CHARACTER_TYPES: readonly Choice[] = [
  { value: 'human', label: 'Human', icon: '🧑' },
  { value: 'animal', label: 'Animal', icon: '🐶' },
  { value: 'creature', label: 'Creature or alien', icon: '👽' },
  { value: 'custom', label: 'Describe it yourself', icon: '✍️' },
]

export const CHARACTER_STYLES: readonly Choice[] = [
  { value: 'realistic', label: 'Realistic', icon: '📷' },
  { value: '3d', label: '3D animated', icon: '🧸' },
  { value: 'cartoon', label: 'Cartoon', icon: '✏️' },
]

export const CHARACTER_GENDERS: readonly Choice[] = [
  { value: 'woman', label: 'Woman' },
  { value: 'man', label: 'Man' },
  { value: 'non-binary person', label: 'Non-binary' },
]

export const CHARACTER_AGES: readonly Choice[] = [
  { value: '18-25', label: '18–25' },
  { value: '25-35', label: '25–35' },
  { value: '35-45', label: '35–45' },
  { value: '45-60', label: '45–60' },
  { value: '60+', label: '60+' },
]

export const CHARACTER_BUILDS: readonly Choice[] = [
  { value: 'slim', label: 'Slim' },
  { value: 'average', label: 'Average' },
  { value: 'athletic', label: 'Athletic' },
  { value: 'curvy', label: 'Curvy' },
  { value: 'broad', label: 'Broad' },
]

/** "Other" means the user types the kind themselves. */
export const OTHER_KIND = 'other'

export const ANIMAL_KINDS: readonly Choice[] = [
  { value: 'dog', label: 'Dog', icon: '🐕' },
  { value: 'cat', label: 'Cat', icon: '🐈' },
  { value: 'bird', label: 'Bird', icon: '🐦' },
  { value: 'bear', label: 'Bear', icon: '🐻' },
  { value: 'fox', label: 'Fox', icon: '🦊' },
  { value: 'rabbit', label: 'Rabbit', icon: '🐇' },
  { value: OTHER_KIND, label: 'Other…' },
]

export const CREATURE_KINDS: readonly Choice[] = [
  { value: 'alien', label: 'Alien', icon: '👽' },
  { value: 'robot', label: 'Robot', icon: '🤖' },
  { value: 'friendly monster', label: 'Monster', icon: '👾' },
  { value: 'dragon', label: 'Dragon', icon: '🐉' },
  { value: 'fairy', label: 'Fairy', icon: '🧚' },
  { value: OTHER_KIND, label: 'Other…' },
]

/** Animals and creatures stand on two legs like a mascot, or the way the real thing does. */
export const CHARACTER_STANCES: readonly Choice[] = [
  { value: 'upright', label: 'Stands like a person' },
  { value: 'natural', label: 'Natural (e.g. on four legs)' },
]

const STYLE_LINE: Record<string, string> = {
  realistic: 'Photorealistic, true-to-life textures and colours.',
  '3d': 'High-quality 3D animated film style, soft stylised shading, clean shapes.',
  cartoon: 'Clean 2D cartoon illustration, bold outlines, flat colours.',
}

/** Free-text fields are short descriptions, never a second prompt. */
export const CHARACTER_TEXT_MAX = 80
/** "Anything else" for an animal or creature carries its whole look, so it gets more room. */
export const CHARACTER_DETAILS_MAX = 200
/** "Describe it yourself" is the whole character, so it gets the most room. Still never a whole prompt. */
export const CHARACTER_DESCRIPTION_MAX = 300

export type CharacterLockSpec = {
  type: CharacterType
  style: string
  // Human
  gender: string
  age: string
  build: string
  skin: string
  hair: string
  clothing: string
  // Animal or creature: the picked kind, or the typed one when the user picked "Other".
  kind: string
  stance: string
  details: string
  // Describe it yourself: the user's own words for who the character is.
  description: string
}

export const DEFAULT_CHARACTER_LOCK: CharacterLockSpec = {
  type: 'human',
  style: 'realistic',
  gender: 'woman',
  age: '25-35',
  build: 'average',
  skin: '',
  hair: '',
  clothing: '',
  kind: '',
  stance: 'upright',
  details: '',
  description: '',
}

type NodeOptions = Record<string, string | number | boolean>

/** The block option key for each answer. */
export const CHARACTER_OPTION_KEY = {
  type: 'characterType',
  style: 'characterStyle',
  gender: 'characterGender',
  age: 'characterAge',
  build: 'characterBuild',
  skin: 'characterSkin',
  hair: 'characterHair',
  clothing: 'characterClothing',
  kind: 'characterKind',
  kindOther: 'characterKindOther',
  stance: 'characterStance',
  details: 'characterDetails',
  description: 'characterDescription',
} as const

function pick(value: unknown, choices: readonly Choice[], fallback: string): string {
  return typeof value === 'string' && choices.some(choice => choice.value === value) ? value : fallback
}

/** Trim, fold whitespace and cap the length so one box cannot carry a whole prompt. */
export function cleanCharacterText(value: unknown, max: number = CHARACTER_TEXT_MAX): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, max).trim()
}

export function kindChoicesFor(type: CharacterType): readonly Choice[] {
  return type === 'animal' ? ANIMAL_KINDS : type === 'creature' ? CREATURE_KINDS : []
}

/** What the block will draw, from its saved answers. Unanswered choices use the defaults. */
export function resolveCharacterLockSpec(options: NodeOptions | undefined): CharacterLockSpec {
  const key = CHARACTER_OPTION_KEY
  const type = pick(options?.[key.type], CHARACTER_TYPES, DEFAULT_CHARACTER_LOCK.type) as CharacterType
  const picked = pick(options?.[key.kind], kindChoicesFor(type), '')
  return {
    type,
    style: pick(options?.[key.style], CHARACTER_STYLES, DEFAULT_CHARACTER_LOCK.style),
    gender: pick(options?.[key.gender], CHARACTER_GENDERS, DEFAULT_CHARACTER_LOCK.gender),
    age: pick(options?.[key.age], CHARACTER_AGES, DEFAULT_CHARACTER_LOCK.age),
    build: pick(options?.[key.build], CHARACTER_BUILDS, DEFAULT_CHARACTER_LOCK.build),
    skin: cleanCharacterText(options?.[key.skin]),
    hair: cleanCharacterText(options?.[key.hair]),
    clothing: cleanCharacterText(options?.[key.clothing]),
    kind: picked === OTHER_KIND ? cleanCharacterText(options?.[key.kindOther]) : picked,
    stance: pick(options?.[key.stance], CHARACTER_STANCES, DEFAULT_CHARACTER_LOCK.stance),
    details: cleanCharacterText(options?.[key.details], CHARACTER_DETAILS_MAX),
    description: cleanCharacterText(options?.[key.description], CHARACTER_DESCRIPTION_MAX),
  }
}

/** True once the user has answered step 1 (what kind). Until then the block must not run. */
export function isCharacterLockAnswered(options: NodeOptions | undefined): boolean {
  return pick(options?.[CHARACTER_OPTION_KEY.type], CHARACTER_TYPES, '') !== ''
}

/** A person can run on the defaults; an animal or creature needs to know what it is; "Describe it
 * yourself" needs a description. */
export function isCharacterLockReady(spec: CharacterLockSpec): boolean {
  if (spec.type === 'human') return true
  if (spec.type === 'custom') return spec.description.length > 0
  return spec.kind.length > 0
}

const SUBJECT: Record<CharacterType, string> = {
  human: 'person (not a real or famous person)',
  animal: 'animal character (not an existing cartoon or film character)',
  creature: 'creature character (not an existing cartoon, film or game character)',
  custom: 'character (not a real or famous person, and not an existing cartoon, film or game character)',
}

function personLine(spec: CharacterLockSpec): string {
  const age = spec.age === '60+' ? 'over 60' : `${spec.age.replace('-', ' to ')} years old`
  const parts = [`a ${spec.gender}, ${age}, ${spec.build} build`]
  if (spec.skin) parts.push(spec.skin)
  if (spec.hair) parts.push(`hair: ${spec.hair}`)
  parts.push(spec.clothing ? `wearing ${spec.clothing}` : 'wearing a simple plain outfit with closed shoes')
  return `The person: ${parts.join('; ')}.`
}

function creatureLine(spec: CharacterLockSpec): string {
  const stance = spec.stance === 'natural' ? 'in its natural stance' : 'standing upright on two legs like a person'
  const article = /^[aeiou]/i.test(spec.kind) ? 'an' : 'a'
  return `The character: ${article} ${spec.kind}, ${stance}${spec.details ? `; ${spec.details}` : ''}.`
}

/** The prompt for one Character lock sheet. Null until an animal or creature knows what it is. */
export function buildCharacterLockPrompt(spec: CharacterLockSpec): string | null {
  if (!isCharacterLockReady(spec)) return null
  const human = spec.type === 'human'
  return [
    `Character reference sheet of one original, made-up ${SUBJECT[spec.type]}, on one wide image.`,
    `Left two thirds: three full-body views of the same character at the same scale, standing on one shared floor line${human ? ', arms relaxed at the sides' : ''}: front view, right side profile, and back view.`,
    'Right third: two head-and-shoulders close-ups of the same face, one straight on and one three-quarter.',
    human ? personLine(spec) : spec.type === 'custom' ? `The character: ${spec.description.replace(/[.\s]+$/, '')}.` : creatureLine(spec),
    human
      ? 'Same face, hair, skin tone, body, height and outfit in every view. Neutral, relaxed expression.'
      : 'Same face, colours, markings, body shape, size and any clothing in every view. Calm, friendly expression.',
    'Plain light grey studio background, soft even lighting, no shadows on the background.',
    STYLE_LINE[spec.style] ?? STYLE_LINE.realistic,
    'No text, no labels, no numbers, no lines, no rulers and no borders anywhere in the image.',
  ].join(' ')
}

/** One line for the answers summary, e.g. "Animal · fox · 3D animated". */
export function characterLockSummary(spec: CharacterLockSpec): string {
  const label = (choices: readonly Choice[], value: string) => choices.find(choice => choice.value === value)?.label ?? value
  const style = label(CHARACTER_STYLES, spec.style)
  if (spec.type === 'human') {
    return [label(CHARACTER_GENDERS, spec.gender), label(CHARACTER_AGES, spec.age), label(CHARACTER_BUILDS, spec.build), style].join(' · ')
  }
  if (spec.type === 'custom') {
    const cut = spec.description.slice(0, 40)
    const short = spec.description.length > 40 ? `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : 40).trimEnd()}…` : spec.description || '—'
    return ['Your own', short, style].join(' · ')
  }
  return [label(CHARACTER_TYPES, spec.type), spec.kind || '—', style].join(' · ')
}
