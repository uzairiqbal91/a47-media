/**
 * ENG-1842: the ad style library. A style is the look a template runs in: camera habits, texture,
 * setting, sound and caption style. Phone UGC reuses the Power Studio UGC template's own lines.
 * `source` names the ad it was seen in (`02_Research/Ad-Formats_Research_v1_2026-11-03.md`) or says
 * it is a house look not yet seen in a researched ad.
 */

import type { AdCategory } from '@/lib/ads/ad-templates'
import { UGC_CAMERA_HABITS, UGC_TEXTURE } from '@/lib/ai/ugc-ad-prompt'

export type AdStyle = {
  id: string
  name: string
  bestFor: string
  camera: string
  texture: string
  setting: string
  /** For product-only and hands-only templates: `silent` means no speech; the clip still has its natural sound. Templates with a person always speak. */
  sound: 'spoken' | 'silent'
  /**
   * ENG-2210: the background music when neither the brief nor the brand names any. Instruments, feel
   * and a rough tempo, never a song, an artist or a well-known track, so every style sounds different.
   */
  music: string
  /** `headline` holds one line; `word-by-word` follows the speech, one word at a time. */
  captions: 'headline' | 'word-by-word'
  source: string
  /** Tag set A, category only: audience and product needs belong to the template. */
  category: readonly AdCategory[]
}

export const AD_STYLES: readonly AdStyle[] = [
  {
    id: 'phone-ugc',
    name: 'Phone UGC',
    bestFor: 'The default. Looks like a real customer filmed it on their phone.',
    camera: UGC_CAMERA_HABITS,
    texture: UGC_TEXTURE,
    setting: 'Their own room at home, lived-in and a little messy.',
    sound: 'spoken',
    music: 'a light bedroom-pop beat with soft electric guitar and a laid-back drum loop, about 95 bpm',
    captions: 'word-by-word',
    source: 'The Ordinary 20 s and Dunkin’ 14 s (lo-fi, phone-shot); Runneth 2025: 42% of top-spending ads are lo-fi. Prompt lines from the Power Studio UGC Ad template (ENG-823).',
    category: ['any'],
  },
  {
    id: 'lo-fi-meme',
    name: 'Lo-fi meme',
    bestFor: 'Deadpan, a bit silly, built to be shared. Pairs with a "pov:" or meme caption.',
    camera: 'Front camera held at arm’s length, flat framing, one sudden snap zoom.',
    texture: 'Flat overhead light, slightly washed out, phone noise, no grading.',
    setting: 'A plain wall, a bed or a car seat. Nothing staged.',
    sound: 'spoken',
    music: 'a goofy, bouncy beat with plucky synths and a boom-bap drum loop, about 100 bpm',
    captions: 'headline',
    source: 'Dunkin’ 14 s POV ad; Runneth 2025: humour in 25% of $1M+ ads vs 14% overall. Related in Ken’s ENG-1828 pull (3 Nov 2026, titles only, not watched): Dunkin’s TikTok "Sadly, we must draw the line somewhere." (100.7k plays).',
    category: ['food-drink', 'any'],
  },
  {
    id: 'green-screen',
    name: 'Green screen',
    bestFor: 'A creator in front of a page, a review or a screenshot they are talking about.',
    camera: 'Front camera, head and shoulders in the lower half of the frame.',
    texture: 'Even soft light on the face, clean phone image.',
    setting: 'Behind them, a flat full-screen image of the product page, slightly blurred.',
    sound: 'spoken',
    music: 'a quick, curious beat with ticking percussion and a bright synth pluck, about 110 bpm',
    captions: 'word-by-word',
    source: 'House look, not yet seen in a researched ad, and nothing in Ken’s ENG-1828 pull (3 Nov 2026) shows it (TikTok green screen effect; /ads copy v2 sample card).',
    category: ['any'],
  },
  {
    id: 'golden-hour',
    name: 'Golden hour',
    bestFor: 'Lifestyle and outdoor products. Warm, aspirational, still handheld.',
    camera: 'Handheld, gentle sway, walking pace.',
    texture: 'Warm low sun, soft lens flare, natural skin, light grain.',
    setting: 'Outdoors in late afternoon: a street, a shopfront or a park.',
    sound: 'spoken',
    music: 'warm, airy acoustic guitar with gentle shaker and soft hand percussion, about 85 bpm',
    captions: 'headline',
    source: 'Dunkin’ 21 s creator ad (outdoors, offer headline at the top).',
    category: ['fashion-footwear', 'food-drink'],
  },
  {
    id: 'desk-flatlay',
    name: 'Desk flat lay',
    bestFor: 'Unboxings and texture shots where only hands show.',
    camera: 'Top-down, locked off, small slow push-ins.',
    texture: 'Soft window light from one side, crisp detail, true colours.',
    setting: 'A clean wooden or stone desk with one or two props.',
    sound: 'silent',
    music: 'tidy, light piano and marimba over a soft, steady click beat, about 100 bpm',
    captions: 'headline',
    source: 'Not yet seen in a watched ad. Related in Ken’s ENG-1828 pull (3 Nov 2026, titles only, not watched): the "#sneaker #unboxing #jordans" trend post (317k plays) and the "Matcha, bubbles, and a little retinal magic" trend (3.9M plays).',
    category: ['skincare-beauty', 'fashion-footwear'],
  },
  {
    id: 'matched-cut',
    name: 'Matched cut',
    bestFor: 'Before and after, and versus. The two sides share one framing, so the change is the only difference.',
    camera: 'The before and after shots use the same framing and the same distance. Cuts land on the change.',
    texture: 'Before shots dull and cool, after shots bright and clean.',
    setting: 'The same spot for both sides.',
    sound: 'spoken',
    music: 'a tight, rhythmic beat with hard hits that land on each cut, about 120 bpm',
    captions: 'headline',
    source: 'Not yet seen in a watched ad. Related in Ken’s ENG-1828 pull (3 Nov 2026, titles only, not watched): medicube’s TikTok top ad "best way to get Korean glass skin" (186k likes), a result-led skincare ad.',
    category: ['skincare-beauty'],
  },
  {
    id: 'clean-studio',
    name: 'Clean studio',
    bestFor: 'Premium products, presenters and texture macros. Calm, polished, still vertical.',
    camera: 'Smooth slider and orbit moves, slow-motion macro, locked eye-level for people.',
    texture: 'Soft key light, gentle shadows, crisp product detail, true colours.',
    setting: 'A seamless backdrop in one of the brand’s colours.',
    sound: 'silent',
    music: 'a calm, polished synth pad with a slow, soft pulse, about 70 bpm',
    captions: 'headline',
    source: 'La Roche-Posay 15 s (benefit headline, texture macro, pack shot). Look from the Power Studio Product Hero template (ENG-824).',
    category: ['skincare-beauty'],
  },
  {
    id: 'bold-motion',
    name: 'Bold motion',
    bestFor: 'Product-only ads with energy: drops, spins, colour floods.',
    camera: 'Fast push-ins, orbit moves and one slow-motion moment.',
    texture: 'High contrast, saturated brand colours, hard light with sharp highlights.',
    setting: 'A bold single-colour set in the brand’s colour.',
    sound: 'silent',
    music: 'punchy percussion with big drum hits and a driving bass, about 125 bpm',
    captions: 'headline',
    source: 'Death Wish Coffee 12 s (pack on a bold single colour) and Allbirds 6 s (headline over the product).',
    category: ['food-drink', 'fashion-footwear'],
  },
]

export function findAdStyle(idOrName: string): AdStyle | null {
  const key = idOrName.trim().toLowerCase().replace(/[\s_]+/g, '-')
  return AD_STYLES.find((style) => style.id === key || style.name.toLowerCase().replace(/\s+/g, '-') === key) ?? null
}
