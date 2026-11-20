/**
 * ENG-1842: the hook patterns, the kinds of opening (0–3 s) a concept picks from. Fish picked H1–H9
 * on 4 Nov (`04_Design/Ad-Library_Hooks-and-Tags_Draft_v1_2026-11-04.md`): H1–H8 were seen in the ads
 * watched for `02_Research/Ad-Formats_Research_v1_2026-11-03.md`, H9 is platform guidance only.
 * The hook line itself is still written per concept (ENG-1830); a pattern only sets the opening shot,
 * the hook caption and whether the hook is spoken.
 *
 * `emotion` and `seeAlso` cross-check each pattern against HubSpot Media's "Viral Marketing Vault"
 * (`02_Research/HubSpot-Viral-Marketing-Vault_v1_2026-11-04.md` §3, 50 hooks by emotion). `seeAlso`
 * holds the vault's hook numbers only: the phrasings are HubSpot's and are not A47 copy.
 */

import type { AdCategory, AdFormatId } from '@/lib/ads/ad-templates'

/** What the ad is for. Sets the default call to action and which hook patterns fit. Default `sales`. */
export const AD_GOALS = ['awareness', 'sales', 'leads'] as const
export type AdGoal = (typeof AD_GOALS)[number]

export const AD_HOOK_PATTERN_IDS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9'] as const
export type AdHookPatternId = (typeof AD_HOOK_PATTERN_IDS)[number]

/** The vault's five emotion groups. */
export type AdHookEmotion = 'curiosity' | 'value' | 'shock' | 'relatability' | 'fomo'

export const AD_HOOK_VAULT_SOURCE = '02_Research/HubSpot-Viral-Marketing-Vault_v1_2026-11-04.md §3'

export type AdHookPattern = {
  id: AdHookPatternId
  name: string
  /** What the viewer sees and reads in the first 3 s. */
  opening: string
  /** `watched` = seen in a researched ad; `guidance` = platform or industry advice, no ad watched. */
  evidence: 'watched' | 'guidance'
  seenIn: string
  /** Templates it suits best. Advice, not a rule: any pattern runs on any template it fits. */
  pairsWith: readonly AdFormatId[]
  emotion: readonly AdHookEmotion[]
  /** Goals it suits. plan_ad notes a pattern picked for another goal, and suggests ones that fit. */
  goals: readonly AdGoal[]
  /** Hook numbers in the HubSpot vault (1–50) that pull the same way. */
  seeAlso: readonly number[]
  /** Only H4: it needs someone talking to the camera. */
  needsPerson?: true
  /** What replaces the template's hook beat. Placeholders as in the templates. */
  hook: {
    camera: string
    action: string
    onScreen: string
    /** `null` drops the spoken hook line; unset keeps the template's own. */
    line?: string | null
  }
  /** ENG-2072: the hook action reworded for one product category. Unlisted categories keep `hook.action`. */
  hookActionByCategory?: Partial<Record<AdCategory, string>>
  /** Overrides the style's caption style for the hook caption only. */
  hookCaptions?: 'headline' | 'word-by-word'
}

export const AD_HOOK_PATTERNS: readonly AdHookPattern[] = [
  {
    id: 'H1',
    name: 'POV moment',
    opening: 'A moment they know, captioned "pov: …". The product appears by second 2.',
    evidence: 'watched',
    seenIn: 'Dunkin’ 14 s',
    pairsWith: ['pov', 'reaction', 'problem'],
    emotion: ['relatability'],
    goals: ['awareness'],
    seeAlso: [32, 39],
    hook: {
      camera: 'Handheld, first person.',
      action: 'A familiar moment: {problem}. A hand reaches for {product} before second 2.',
      onScreen: 'pov: {hook}',
      line: null,
    },
  },
  {
    id: 'H2',
    name: 'Offer first',
    opening: 'The offer as a headline from frame 0. The product is in hand by 2.5 s.',
    evidence: 'watched',
    seenIn: 'Dunkin’ 21 s',
    pairsWith: ['talking-head', 'presenter', 'motion'],
    emotion: ['value', 'fomo'],
    goals: ['sales'],
    seeAlso: [42, 47],
    hook: {
      camera: 'Handheld close-up.',
      action: '{product} is held up to the camera before second 2.',
      onScreen: '{offer}',
    },
    hookCaptions: 'headline',
  },
  {
    id: 'H3',
    name: 'Result first',
    opening: 'The result the product promises, with a benefit headline.',
    evidence: 'watched',
    seenIn: 'La Roche-Posay 15 s',
    pairsWith: ['before-and-after', 'texture'],
    emotion: ['value', 'curiosity'],
    goals: ['sales', 'awareness'],
    seeAlso: [7, 17],
    hook: {
      camera: 'Close-up, good light.',
      action: 'The result {product} gives is already there: {problem} gone. {product} sits in frame.',
      onScreen: '{hook}',
    },
    hookCaptions: 'headline',
  },
  {
    id: 'H4',
    name: 'Product in hand, mid-sentence',
    opening: 'Lo-fi. Someone already talking, product held to the camera, captions word by word.',
    evidence: 'watched',
    seenIn: 'The Ordinary 20 s, Dunkin’ 21 s',
    pairsWith: ['talking-head', 'problem', 'reaction'],
    emotion: ['value'],
    goals: ['sales', 'leads'],
    seeAlso: [14, 18],
    needsPerson: true,
    hook: {
      camera: 'Front camera, handheld, a little too close.',
      action: 'They are already mid-sentence, {product} held up beside their face.',
      onScreen: '{hook}',
      line: '{hook}',
    },
    hookCaptions: 'word-by-word',
  },
  {
    id: 'H5',
    name: 'Bold claim',
    opening: 'One short claim as a headline over the product. The claim comes from the brief (`claim`), never made up.',
    evidence: 'watched',
    seenIn: 'Allbirds 6 s',
    pairsWith: ['motion', 'reveal', 'presenter'],
    emotion: ['shock'],
    goals: ['sales'],
    seeAlso: [22, 29],
    hook: {
      camera: 'Hero shot, the product fills the frame.',
      action: '{product} stands centre frame in strong light.',
      onScreen: '{claim}',
    },
    hookCaptions: 'headline',
  },
  {
    id: 'H6',
    name: 'Texture open',
    opening: 'Slow macro of the product’s texture. No words, one short caption.',
    evidence: 'watched',
    seenIn: 'La Roche-Posay 15 s, The Ordinary 20 s (as mid-ad shots, not openers); Runneth 2025: ASMR demos',
    pairsWith: ['texture', 'unboxing'],
    emotion: ['curiosity'],
    goals: ['awareness'],
    seeAlso: [],
    hook: {
      camera: 'Extreme macro, slow motion.',
      action: 'The surface of {product} up close: it catches the light and gives under a touch.',
      onScreen: '{hook}',
      line: null,
    },
    // ENG-2072: the opening above suits any product. Skincare keeps the drop; food and drink are poured or cut.
    hookActionByCategory: {
      'skincare-beauty': 'The texture of {product} up close: a drop spreads, a surface gives.',
      'food-drink': '{product} up close as it is poured, cut or pulled apart.',
    },
    hookCaptions: 'headline',
  },
  {
    id: 'H7',
    name: 'Brand tease',
    opening: 'Brand art out of black, then the pack on a bold colour.',
    evidence: 'watched',
    seenIn: 'Death Wish Coffee 12 s',
    pairsWith: ['reveal'],
    emotion: ['curiosity'],
    goals: ['awareness'],
    seeAlso: [],
    hook: {
      camera: 'Out of black, slow push-in.',
      action: 'The brand’s art comes out of darkness, then {product} lands on one bold colour.',
      onScreen: '{hook}',
      line: null,
    },
    hookCaptions: 'headline',
  },
  {
    id: 'H8',
    name: 'Mid-action',
    opening: 'Opens in the middle of using the product: walking in the shoes, pouring the drink.',
    evidence: 'watched',
    seenIn: 'Allbirds 34 s (shoe on foot)',
    pairsWith: ['presenter', 'unboxing', 'versus', 'storytime', 'routine'],
    emotion: ['curiosity'],
    goals: ['awareness', 'sales'],
    seeAlso: [3],
    hook: {
      camera: 'Handheld, already moving.',
      action: '{product} is already in use from the first frame. No set-up shot.',
      onScreen: '{hook}',
    },
  },
  {
    id: 'H9',
    name: 'Problem callout',
    opening: 'Opens on the pain, with the product in reach.',
    evidence: 'guidance',
    seenIn: 'Guidance only (TikTok: say the proposition in 3 s)',
    pairsWith: ['problem', 'versus', 'before-and-after'],
    emotion: ['relatability'],
    goals: ['leads', 'sales'],
    seeAlso: [33, 37],
    hook: {
      camera: 'Handheld close-up.',
      action: 'The pain first: {problem}, with {product} in reach.',
      onScreen: '{hook}',
    },
  },
]

/** Takes the id (`h4`, `H4`) or the name, in any case. */
/** ENG-2072: the pattern with its hook action worded for the product's category, when it has one. */
export function adHookPatternForCategory(pattern: AdHookPattern, category: AdCategory | undefined): AdHookPattern {
  const action = category ? pattern.hookActionByCategory?.[category] : undefined
  return action ? { ...pattern, hook: { ...pattern.hook, action } } : pattern
}

export function findAdHookPattern(idOrName: string): AdHookPattern | null {
  const key = idOrName.trim().toLowerCase()
  const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return AD_HOOK_PATTERNS.find((pattern) => pattern.id.toLowerCase() === key || slug(pattern.name) === slug(key)) ?? null
}
