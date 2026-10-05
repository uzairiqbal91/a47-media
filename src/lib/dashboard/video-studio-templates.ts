/**
 * ENG-960 — Video Studio Templates tab (and empty-Creations starters).
 * Separate from `inspirationCatalog` so Home keeps Electric drift and the rest.
 */

import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { productHeroStarterPromptText } from '@/lib/power-studio/templates/product-hero'
import { ugcAdStarterPromptText } from '@/lib/power-studio/templates/ugc-ad'

/** Exact PDF prompts from Ken’s Website video pack (Videos 4 / 22 / 21 / 17). */
const FASHION_PROMPT =
  "She takes two slow, poised steps toward the camera — unhurried old-Hollywood runway pacing, her hips and shoulders swaying gently with the gown's rhythm — and settles her weight elegantly on the second step, coming to a graceful stop. Her face stays completely stable throughout: gaze held steadily off to her left exactly as it is, chin level, expression unchanged, no turn toward the lens, no blink until the final moment — one slow blink as she stops. The satin gown performs: sheens traveling down the fabric with each step, the skirt swaying and settling, the small beaded clutch swinging gently at her hand and stilling as she stops. Behind her, the porter with the brass luggage cart continues walking slowly away down the corridor, receding into the warm depth, the cart's brass catching one glint. The art-deco sconces stay fixed, breathing softly in brightness, their starburst flares pulsing gently once as she passes the nearest pair; the framed pictures, patterned carpet, and elevator remain locked. A faint warmth of golden haze drifts almost imperceptibly through the corridor's depth. No camera movement — locked frame, letting her approach fill it. Stately, magnetic, entrance-scene pacing. No warping of her face, hands, the gown, or the clutch; no color shifts; no new objects."

const FOOD_PROMPT =
  "45-degree close-up of a chef's hands placing a final micro-garnish on a beautifully plated dish with tweezers, thin wisps of steam curling upward, warm ambient restaurant light, rich appetizing colours, shallow depth of field, slow motion, fine-dining mood."

const LIFESTYLE_PROMPT =
  'Handheld-style sweeping move through a buzzing specialty café — barista working the machine, people laughing at tables, sunlight streaming through large windows, warm film tone, natural fast movement, lively and authentic atmosphere.'

const CINEMATIC_PROMPT =
  'Cinematic aerial drone shot, opening skimming just above glassy turquoise water as the low sun scatters gold across gentle ripples. Sleek white yachts and traditional wooden dhows rest at anchor, long reflections stretching across the calm sea. The drone glides into a smooth forward push and gentle rising arc — water gives way to pristine white sand, then reveals a sweeping modern minimalist resort: clean architectural lines, infinity pools spilling toward the shore, palm-lined boardwalks, sun loungers catching warm light. Beyond it, ochre desert dunes roll to the horizon where two safari jeeps trail soft plumes of dust. Golden hour light rakes across everything, casting long soft shadows and glowing highlights. Teal-and-amber cinematic grade, anamorphic lens with subtle flare, light atmospheric haze, rich depth of field. Movement is fluid and weightless, the reveal unfolding gracefully. Aspirational, expansive, quietly luxurious — a destination that feels both untouched and effortlessly refined. Shot on cinema camera, photorealistic, ultra-detailed, 24fps.'

/**
 * Locked Video Studio library order (ENG-960).
 * Starters on empty Creations = the first three.
 */
export const VIDEO_STUDIO_TEMPLATES: readonly VideoInspirationItem[] = [
  {
    id: 'video-studio-ugc-ad',
    title: 'UGC ad',
    alt: 'A person filming a phone UGC ad at home',
    prompt: ugcAdStarterPromptText(),
    type: 'video',
    previewSrc: '/power-studio/ugc/dry-hair-girl.mp4',
    posterSrc: '/video-studio/templates/ugc-ad.webp',
    width: 720,
    height: 1280,
    publishedAt: '2026-10-02T09:00:00.000Z',
    rank: 1,
    featured: true,
  },
  {
    id: 'video-studio-product-hero',
    title: 'Product hero',
    alt: 'A product pack shot with a slow push-in',
    prompt: productHeroStarterPromptText(),
    type: 'video',
    previewSrc: '/power-studio/showreel/product-hero-tommy.mp4',
    posterSrc: '/video-studio/templates/product-hero.webp',
    width: 480,
    height: 854,
    publishedAt: '2026-10-02T09:00:00.000Z',
    rank: 2,
    featured: true,
  },
  {
    id: 'video-studio-fashion',
    title: 'Fashion',
    alt: 'A woman in a satin gown walking a hotel corridor',
    prompt: FASHION_PROMPT,
    type: 'video',
    previewSrc: '/video-studio/templates/fashion.mp4',
    posterSrc: '/video-studio/templates/fashion.webp',
    width: 720,
    height: 1280,
    publishedAt: '2026-10-02T09:00:00.000Z',
    rank: 3,
    featured: true,
  },
  {
    id: 'video-studio-food',
    title: 'Food',
    alt: 'A chef placing a micro-garnish on a plated dish',
    prompt: FOOD_PROMPT,
    type: 'video',
    previewSrc: '/video-studio/templates/food.mp4',
    posterSrc: '/video-studio/templates/food.webp',
    width: 1280,
    height: 720,
    publishedAt: '2026-10-02T09:00:00.000Z',
    rank: 4,
    featured: true,
  },
  {
    id: 'video-studio-lifestyle',
    title: 'Lifestyle',
    alt: 'A handheld sweep through a busy specialty café',
    prompt: LIFESTYLE_PROMPT,
    type: 'video',
    previewSrc: '/video-studio/templates/lifestyle.mp4',
    posterSrc: '/video-studio/templates/lifestyle.webp',
    width: 1280,
    height: 720,
    publishedAt: '2026-10-02T09:00:00.000Z',
    rank: 5,
    featured: true,
  },
  {
    id: 'video-studio-cinematic',
    title: 'Cinematic',
    alt: 'An aerial golden-hour push over water toward a resort',
    prompt: CINEMATIC_PROMPT,
    type: 'video',
    previewSrc: '/video-studio/templates/cinematic.mp4',
    posterSrc: '/video-studio/templates/cinematic.webp',
    width: 1280,
    height: 720,
    publishedAt: '2026-10-02T09:00:00.000Z',
    rank: 6,
    featured: true,
  },
]
