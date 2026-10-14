import type { MusicLength, MusicTrackType } from '@/lib/ai/music-model'

/**
 * The three starter briefs on the empty Music stage (ENG-1244, Fish picked option A, 14 Oct).
 * One click fills the Music panel: track type, length and brief. Nothing generates on its own.
 * Covers are real A47 outputs from the landing (public/landing/{caferush,palmride,goldgown}.jpg), resized.
 * There are no music samples yet, so the cards don't play (TBC: a sample per starter).
 */
export interface MusicStarter {
  id: string
  title: string
  coverSrc: string
  trackType: MusicTrackType
  length: MusicLength
  brief: string
}

export const MUSIC_STARTERS: readonly MusicStarter[] = [
  {
    id: 'cafe-morning', title: 'Café morning', coverSrc: '/studio/music/cafe-morning.jpg', trackType: 'background', length: 'clip',
    brief: 'Warm lo-fi beat with soft piano, brushed drums and vinyl crackle. Relaxed, for a café reel.',
  },
  {
    id: 'golden-hour-ride', title: 'Golden hour ride', coverSrc: '/studio/music/golden-hour-ride.jpg', trackType: 'song', length: 'clip',
    brief: 'Upbeat summer pop with bright guitar and a catchy chorus about the open road.',
  },
  {
    id: 'red-carpet', title: 'Red carpet', coverSrc: '/studio/music/red-carpet.jpg', trackType: 'background', length: 'full',
    brief: 'Slow cinematic strings that build to a confident swell, for a fashion film.',
  },
]
