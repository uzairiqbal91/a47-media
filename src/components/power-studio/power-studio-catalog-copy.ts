/**
 * Card copy and families for the Power Studio add list (ENG-1147).
 *
 * Copy: Ken's ENG-1147 comment (9 Oct), checked against `staging`. Fish picked the one-sentence card
 * with setting chips, and families that open in place (10 Oct).
 *
 * Every catalog row needs an entry here (see power-studio-catalog.test.ts), so a new block can't ship
 * without its card. Resolution and Length chips are read from the model registry at render, so they
 * can't drift. Only the other settings live here.
 */

import type { CatalogCategory } from './power-studio-catalog'

/** A setting a person can change on the block. `start` is what a new block starts on. One chip = fixed range. */
export type CatalogChipSet = { label: string; chips: string[]; start?: string }

export type CatalogCardCopy = {
  /** Short line under the model name inside an open family. */
  hint: string
  /** What it's for, with anything it must have folded in. */
  sentence: string
  /** Settings beyond Resolution and Length (sound, shape, quality, follow, style). */
  settings?: CatalogChipSet[]
  /** Length follows the input clip, so the registry's duration range would mislead. */
  lengthFollowsClip?: boolean
  /** Fixed facts a person needs before adding the block. */
  limits?: string
}

const IMAGE_LIMITS = 'Prompt up to 1,000 characters. Each picture up to 10 MB.'
const GPT_SETTINGS: CatalogChipSet[] = [
  { label: 'Quality', chips: ['Low', 'Medium', 'High'], start: 'Medium' },
  { label: 'Shape', chips: ['Square', 'Tall', 'Wide'], start: 'Square' },
]
const SHAPE: CatalogChipSet = { label: 'Shape', chips: ['Square', 'Tall', 'Wide'], start: 'Square' }
const SOUND_ON: CatalogChipSet = { label: 'Sound', chips: ['On', 'Off'], start: 'On' }
const SOUND_PAID: CatalogChipSet = { label: 'Sound', chips: ['Off', 'On +50%'], start: 'Off' }

export const CATALOG_CARD_COPY: Record<string, CatalogCardCopy> = {
  'tool-prompt': {
    hint: 'Words for the next block',
    sentence: 'Write what you want, then wire it into any image or video block.',
  },
  'tool-upload-image': {
    hint: 'Your product, face or frame',
    sentence: 'Add your own product, face, scene or frame. Any block can use it.',
    limits: 'JPEG, PNG, WebP or iPhone HEIC (up to 4 MB).',
  },
  'tool-upload-video': {
    hint: 'A clip to animate or restyle',
    sentence: 'Add your own clip to animate from, copy moves from or restyle.',
    limits: 'MP4 or MOV.',
  },
  'tool-cyber-casting': {
    hint: 'For a person who appears in more than one shot',
    sentence:
      'A short casting clip of your character turning to the camera, made on Seedance 2.5. Wire in the character picture, check the clip, then wire it into your final video as a reference.',
    limits: 'Use it when the same person appears in more than one shot or video. Priced like any Seedance 2.5 clip.',
  },
  'tool-remove-background': {
    hint: 'Transparent PNG or WebM cut-out',
    sentence: 'Wire in a photo or a video and get the product or person on a see-through background. It also lands in your library.',
    limits: 'Photos up to 10 MB. Videos up to 30 seconds, 1080p and 30 fps. You see the price before it starts.',
  },
  'tool-upscale': {
    hint: 'Upscale with Proteus, Starlight or Astra',
    sentence: 'Wire in a video and get a sharper 1080p or 4K copy from Topaz. Proteus sharpens, Starlight rebuilds detail, Astra adds new detail. It also lands in your library.',
    limits: 'Videos up to 60 seconds. You see the price before it starts.',
  },
  'tool-smart-crop': {
    hint: 'Free: make a clip tall, square or wide',
    sentence:
      'Wire in a video and pick a new shape. It cuts that shape out of your video and follows the biggest face, or the person you name. Best for going taller. It also lands in your library.',
    limits: 'Free, 100 a day. Clips up to 10 seconds, one shape per run.',
  },
  'tool-reframe': {
    hint: 'AI fill: keep the whole picture in a new shape',
    sentence:
      'Wire in a video and pick a new shape. Luma keeps the whole picture and adds new picture to fill the extra space. Best for going wider. It also lands in your library.',
    limits: 'Clips up to 10 seconds, one shape per run. $0.27 a second at 720p, $0.81 at 1080p (wide and square only). You see the price first.',
  },

  'image-seedream': {
    hint: 'Quick, many references',
    sentence: 'Quick images from a prompt and up to 14 reference pictures.',
    limits: `Always 2K, one shape. ${IMAGE_LIMITS}`,
  },
  'image-scale-chart': {
    hint: 'Person and product at their real sizes',
    sentence: 'Draws the person and the product at their real sizes, 2 takes to pick from, so the video keeps the product the right size.',
    limits: 'Needs a person, a product photo and the product’s size in cm. Square image.',
  },
  'image-character-lock': {
    hint: 'Make up a person, seen from every side',
    sentence:
      'Describe a made-up person and get one picture of them from the front, side and back, plus face close-ups. 2 takes to pick from. Comes wired to Cyber casting.',
    limits: 'No photo needed. Wide image. Priced like 2 GPT Image 2.5 Flare images.',
  },
  'image-seedream-pro': {
    hint: 'Edits close to your references',
    sentence: 'Edits that keep your product or face close to up to 10 references.',
    limits: `Always 2K, one shape. ${IMAGE_LIMITS}`,
  },
  'image-seedream-5-5': {
    hint: 'Newest Seedream, steady edits',
    sentence: 'Keeps a picture consistent across several rounds of edits, with up to 10 references.',
    limits: `Always 2K, one shape. ${IMAGE_LIMITS}`,
  },
  'image-gpt-image-2.5-flare': {
    hint: 'Fast, follows long prompts',
    sentence: 'Fast images that follow long, exact prompts, with up to 10 references.',
    settings: GPT_SETTINGS,
    limits: IMAGE_LIMITS,
  },
  'image-gpt-image-2.5-sunburst': {
    hint: 'Tuned for visual quality',
    sentence: 'Images tuned for visual quality, with up to 10 references.',
    settings: GPT_SETTINGS,
    limits: IMAGE_LIMITS,
  },
  'image-nano-banana-pro': {
    hint: 'Readable text, true edits',
    sentence: 'Images with readable text, and edits that stay true to up to 14 references.',
    settings: [SHAPE],
    limits: `20 MB of pictures in total. ${IMAGE_LIMITS}`,
  },
  'image-nano-banana-flash': {
    hint: 'Fast everyday images',
    sentence: 'Fast everyday images and edits, with up to 10 references.',
    settings: [SHAPE],
    limits: IMAGE_LIMITS,
  },

  'video-seedance-2-5-frames': {
    hint: 'From words, or start and end frames',
    sentence: 'A clip from words, or one that starts or ends on a picture you choose.',
    settings: [SOUND_ON],
    limits: 'A last frame needs a first frame.',
  },
  'video-seedance-2-5': {
    hint: 'Keeps people and products the same',
    sentence: 'A clip that keeps the people, products or places from up to 30 pictures and 10 clips.',
    settings: [SOUND_ON],
    limits: 'Up to 10 clips, 2–30 s each, 30 s in total.',
  },
  'video-seedance-2-5-flash-frames': {
    hint: 'Faster and cheaper, up to 720p',
    sentence: 'A quicker clip from words, or one that starts or ends on a picture you choose. 480p or 720p.',
    settings: [SOUND_ON],
    limits: 'A last frame needs a first frame. No 1080p.',
  },
  'video-seedance-2-5-flash': {
    hint: 'Faster references, up to 720p',
    sentence: 'A quicker clip that keeps the people, products or places from up to 10 pictures and 5 clips.',
    settings: [SOUND_ON],
    limits: 'Up to 20 files: 10 pictures, 5 clips (2–30 s each, 30 s in total), 5 sounds. No 1080p.',
  },
  'video-kling-3-0': {
    hint: 'First to last frame, up to 4K',
    sentence: 'A clip that moves from a first picture to a last one.',
    settings: [SOUND_PAID],
  },
  'video-kling-3-0-turbo': {
    hint: 'Faster, sound always on',
    sentence: 'A faster Kling clip with sound, from words or a start picture.',
    limits: 'Sound is always on. No last frame.',
  },
  'video-kling-3-0-omni': {
    hint: 'Scene and style from your pictures',
    sentence: 'A Kling clip that takes its scene and style from up to 7 of your pictures.',
    settings: [SOUND_PAID],
  },
  'video-kling-3-0-motion': {
    hint: 'Your person, your clip’s moves',
    sentence: 'Give it a picture of a person and a clip of moves. The person does those moves.',
    settings: [
      { label: 'Follow', chips: ['The clip', 'The picture'], start: 'The clip' },
      { label: 'Sound', chips: ['Keep clip sound', 'Off'], start: 'Keep clip sound' },
    ],
    lengthFollowsClip: true,
    limits: 'As long as the clip, up to 30 s, or 10 s when it follows the picture.',
  },
  'video-minimax-h3-max': {
    hint: 'From words, a picture or two frames',
    sentence: 'A clip with sound from words, one picture, or a first and last frame.',
  },
  'video-minimax-h3-max-reference': {
    hint: 'Built from what you name',
    sentence: 'A clip with sound built from the 1–9 pictures and clips you name in your prompt.',
    limits: 'Up to 3 clips, 15 s in total.',
  },
  'video-wan3.0-t2v': {
    hint: 'Keeps one character the same',
    sentence: 'A clip from words, a start picture, or up to 5 references that keep one character the same.',
    limits: 'Up to 10 s with references.',
  },
  'video-happyhorse-1.1-t2v': {
    hint: 'Keeps one character the same',
    sentence: 'A clip from words, a start picture, or up to 9 references that keep one character the same.',
  },
  'video-gemini-omni-flash': {
    hint: 'Quick 10 s clip with sound',
    sentence: 'A quick clip of about 10 seconds with sound, from words and up to 4 pictures.',
    settings: [{ label: 'Shape', chips: ['Wide', 'Tall'], start: 'Wide' }],
    limits: 'The model picks the length, up to 10 s. 720p.',
  },
  'video-genjutsu-motion-transfer': {
    hint: 'Your clip’s moves on your pictures',
    sentence: 'Your clip’s moves, done by the people or things in 1–8 of your pictures.',
    lengthFollowsClip: true,
    limits: 'The clip must be at least 4 s. As long as the clip, charged up to 30 s.',
  },
  'video-genjutsu-object-swap': {
    hint: 'Swap one thing in your clip',
    sentence: 'Your clip, with one thing swapped for something from 1–8 of your pictures.',
    lengthFollowsClip: true,
    limits: 'The clip must be at least 4 s. Its first frame should be about 640×640 or bigger.',
  },
  'video-genjutsu-light-motion-transfer': {
    hint: 'Cheaper moves on your pictures',
    sentence: 'Your clip’s moves, done by the people or things in 1–8 of your pictures. Cheaper, for clips up to 15 s.',
    lengthFollowsClip: true,
    limits: 'The clip must be 4 to 15 s. As long as the clip.',
  },
  'video-genjutsu-light-object-swap': {
    hint: 'Cheaper swap in your clip',
    sentence: 'Your clip, with one thing swapped for something from 1–8 of your pictures. Cheaper, for clips up to 15 s.',
    lengthFollowsClip: true,
    limits: 'The clip must be 4 to 15 s. Its first frame should be about 640×640 or bigger.',
  },
  'video-genjutsu-restyle': {
    hint: 'Redraw your clip in a style',
    sentence: 'Your clip, redrawn in one of 20 styles such as anime, felt puppet or low-poly.',
    settings: [{ label: 'Style', chips: ['20 styles'] }],
    lengthFollowsClip: true,
    limits: 'The clip must be at least 4 s.',
  },
}

/** Similar models behind one row. The order is the order people meet them. One member = a plain tile. */
export type CatalogFamily = { id: string; category: CatalogCategory; name: string; line: string; members: string[] }

export const CATALOG_FAMILIES: CatalogFamily[] = [
  { id: 'seedream', category: 'image', name: 'Seedream', line: 'Quick 2K images and close edits', members: ['image-seedream', 'image-seedream-pro', 'image-seedream-5-5'] },
  { id: 'nano-banana', category: 'image', name: 'Nano Banana', line: 'Readable text and everyday edits', members: ['image-nano-banana-flash', 'image-nano-banana-pro'] },
  { id: 'gpt-image', category: 'image', name: 'GPT Image 2.5', line: 'Long, exact prompts', members: ['image-gpt-image-2.5-flare', 'image-gpt-image-2.5-sunburst'] },

  { id: 'seedance', category: 'video', name: 'Seedance 2.5', line: 'From words, frames or references', members: ['video-seedance-2-5-frames', 'video-seedance-2-5', 'video-seedance-2-5-flash-frames', 'video-seedance-2-5-flash'] },
  { id: 'kling', category: 'video', name: 'Kling 3.0', line: 'Up to 4K, frames and motion', members: ['video-kling-3-0', 'video-kling-3-0-turbo', 'video-kling-3-0-omni', 'video-kling-3-0-motion'] },
  { id: 'minimax', category: 'video', name: 'MiniMax H3', line: 'Clips with sound', members: ['video-minimax-h3-max', 'video-minimax-h3-max-reference'] },
  { id: 'dashscope', category: 'video', name: 'Wan and HappyHorse', line: 'Keep one character the same', members: ['video-wan3.0-t2v', 'video-happyhorse-1.1-t2v'] },
  { id: 'gemini', category: 'video', name: 'Gemini Omni Flash', line: 'Quick 10 s clip with sound', members: ['video-gemini-omni-flash'] },
  { id: 'edit-clip', category: 'video', name: 'Edit your clip', line: 'Move, swap or restyle a clip', members: ['video-genjutsu-motion-transfer', 'video-genjutsu-object-swap', 'video-genjutsu-restyle', 'video-genjutsu-light-motion-transfer', 'video-genjutsu-light-object-swap'] },
]
