import { describe, it, expect } from 'vitest'
import { buildReelHandover, type ReelHandoverInput } from '../build-reel-handover'
import {
  BRAND_FONTS,
  COLOR_CORAL,
  MUSIC_DUCK_DB,
  type ReelSpec,
  type ReelSegment,
} from '@/lib/ai/reel/reel-models'

// The A47 "Marketing teams are saving 2.5 hours per day" reel: hook → 2.5hr stat →
// 4 numbered task cards → soft CTA. 7 segments; 5 of them b-roll.
function makeSpec(reelFormat: ReelSpec['reelFormat']): ReelSpec {
  const seg = (s: Partial<ReelSegment> & Pick<ReelSegment, 'startSec' | 'endSec' | 'vinRole'>): ReelSegment => ({
    kind: 'broll',
    captionText: 'caption',
    ...s,
  })
  const arollKind = reelFormat === 'faceless' ? 'broll' : 'aroll'
  return {
    reelFormat,
    segments: [
      seg({
        kind: arollKind,
        vinRole: 'open_loop',
        startSec: 0,
        endSec: 4,
        captionText: 'Marketing teams are drowning in busywork',
        overlay: { kind: 'hook', text: 'Marketing teams are drowning' },
      }),
      seg({
        vinRole: 'credibility',
        startSec: 4,
        endSec: 8,
        captionText: 'saving two and a half hours every day',
        overlay: { kind: 'stat', text: 'hours saved per day', emphasisText: '2.5' },
        brollShot: { prompt: 'twelve browser tabs', shotSize: 'ECU', angle: 'eye', shotType: 'insert', movement: 'push-in' },
      }),
      seg({
        vinRole: 'escalation',
        startSec: 8,
        endSec: 13,
        captionText: 'draft the newsletter',
        overlay: { kind: 'task', text: 'Draft the newsletter', emphasisText: '1' },
        brollShot: { prompt: 'a dashboard', shotSize: 'MS', angle: 'eye', shotType: 'cutaway', movement: 'static' },
      }),
      seg({
        vinRole: 'escalation',
        startSec: 13,
        endSec: 18,
        captionText: 'schedule the posts',
        overlay: { kind: 'task', text: 'Schedule the posts', emphasisText: '2' },
        brollShot: { prompt: 'a calendar', shotSize: 'MS', angle: 'eye', shotType: 'cutaway', movement: 'pan' },
      }),
      seg({
        vinRole: 'escalation',
        startSec: 18,
        endSec: 23,
        captionText: 'summarize analytics',
        overlay: { kind: 'task', text: 'Summarize analytics', emphasisText: '3' },
        brollShot: { prompt: 'a chart', shotSize: 'CU', angle: 'eye', shotType: 'insert', movement: 'static' },
      }),
      seg({
        vinRole: 'escalation',
        startSec: 23,
        endSec: 28,
        captionText: 'clear the Friday inbox',
        overlay: { kind: 'task', text: 'Clear the inbox', emphasisText: '4' },
        brollShot: { prompt: 'a Friday inbox', shotSize: 'MS', angle: 'high', shotType: 'insert', movement: 'static' },
      }),
      seg({
        kind: arollKind,
        vinRole: 'payoff',
        startSec: 28,
        endSec: 32,
        captionText: 'try A47 today',
        overlay: { kind: 'cta', text: 'Try A47 today' },
      }),
    ],
  }
}

const BROLL_URLS = [
  'https://sb.example.com/reel/broll-1.mp4',
  'https://sb.example.com/reel/broll-2.mp4',
  'https://sb.example.com/reel/broll-3.mp4',
  'https://sb.example.com/reel/broll-4.mp4',
  'https://sb.example.com/reel/broll-5.mp4',
]

const PRESENTER_URL = 'https://sb.example.com/reel/presenter.mp4'
const VOICE_URL = 'https://sb.example.com/reel/voice.wav'
const MUSIC_URL = 'https://sb.example.com/reel/music.mp3'

function ugcInput(): ReelHandoverInput {
  return {
    reelFormat: 'ugc_ad',
    reelSpec: makeSpec('ugc_ad'),
    presenterVideoUrl: PRESENTER_URL,
    brollClipUrls: BROLL_URLS,
    musicUrl: MUSIC_URL,
    aspectRatio: '9:16',
  }
}

describe('buildReelHandover — ugc_ad (2.5hr reel)', () => {
  const md = buildReelHandover(ugcInput())

  it('includes the STEP-0 preflight (ffmpeg, fonts, whisper)', () => {
    expect(md).toContain('STEP 0 — PREFLIGHT')
    expect(md).toContain('ffmpeg -version')
    expect(md).toContain('ffprobe -version')
    expect(md).toContain('curl --version')
    expect(md).toMatch(/Fraunces\.ttf/)
    expect(md).toMatch(/Inter\.ttf/)
    expect(md).toMatch(/whisper/i)
  })

  it('embeds the presenter URL and ALL b-roll URLs in order', () => {
    expect(md).toContain(PRESENTER_URL)
    for (const u of BROLL_URLS) expect(md).toContain(u)
    // order preserved
    const positions = BROLL_URLS.map(u => md.indexOf(u))
    const sorted = [...positions].sort((a, b) => a - b)
    expect(positions).toEqual(sorted)
  })

  it('renders a cut timeline whose boundaries match the ReelSpec (no off-by-one)', () => {
    const spec = makeSpec('ugc_ad')
    for (const seg of spec.segments) {
      expect(md).toContain(`${seg.startSec}s → ${seg.endSec}s`)
    }
    // ASS overlay times use exact centisecond boundaries
    expect(md).toContain('0:00:08.00,0:00:13.00') // task 1 window 8s→13s
    expect(md).toContain('0:00:04.00,0:00:08.00') // stat window 4s→8s
  })

  it('has the whisper caption step and the sidechaincompress/amix duck block', () => {
    expect(md).toMatch(/Captions \(local\)/i)
    expect(md).toContain('sidechaincompress')
    expect(md).toContain('amix')
    expect(md).toContain(`${MUSIC_DUCK_DB} dB`)
    expect(md).toContain(MUSIC_URL)
  })

  it('emits an ASS Dialogue event for every overlay card', () => {
    const overlayCount = makeSpec('ugc_ad').segments.filter(s => s.overlay).length
    const dialogues = md.match(/^Dialogue:/gm) ?? []
    expect(dialogues.length).toBe(overlayCount)
    expect(md).toContain('Draft the newsletter')
    expect(md).toContain('Try A47 today')
    expect(md).toContain('hours saved per day')
  })

  it('styles task-card numbers coral and hook/stat with Fraunces', () => {
    expect(md).toContain(COLOR_CORAL)
    expect(md).toContain(BRAND_FONTS.headline) // Fraunces
    // Card style (hook/stat/cta) is bound to the headline font
    expect(md).toMatch(new RegExp(`Style: Card,${BRAND_FONTS.headline}`))
    // task cards ride the Supporting (Inter) style, numbers wrapped in coral
    expect(md).toMatch(new RegExp(`Style: Supporting,${BRAND_FONTS.body}`))
  })

  it('exports 9:16 h264/aac', () => {
    expect(md).toContain('reel_final.mp4')
    expect(md).toMatch(/9:16/)
    expect(md).toContain('libx264')
    expect(md).toContain('aac')
  })

  it('states the hard-cut / re-encode / permanent-URL invariants', () => {
    expect(md).toMatch(/HARD CUTS/)
    expect(md).toMatch(/never.*cross-dissolve/i)
    expect(md).toMatch(/-shortest/)
    expect(md).toMatch(/PERMANENT Supabase URLs/i)
  })
})

describe('buildReelHandover — faceless (no presenter track)', () => {
  const md = buildReelHandover({
    reelFormat: 'faceless',
    reelSpec: makeSpec('faceless'),
    voiceAudioUrl: VOICE_URL,
    brollClipUrls: BROLL_URLS,
    musicUrl: MUSIC_URL,
    aspectRatio: '9:16',
  })

  it('uses the standalone VO as master and has NO presenter track', () => {
    expect(md).toContain(VOICE_URL)
    expect(md).not.toContain(PRESENTER_URL)
    expect(md).toMatch(/faceless — no presenter/i)
    expect(md).not.toContain('presenter[0:')
  })

  it('is still a valid recipe: preflight, b-roll URLs, captions, duck, 9:16 export', () => {
    expect(md).toContain('STEP 0 — PREFLIGHT')
    for (const u of BROLL_URLS) expect(md).toContain(u)
    expect(md).toMatch(/Captions \(local\)/i)
    expect(md).toContain('sidechaincompress')
    expect(md).toContain('amix')
    expect(md).toContain('reel_final.mp4')
    expect(md).toMatch(/9:16/)
  })

  it('drives the master audio length with -t (not -shortest)', () => {
    expect(md).toMatch(/-t <VO duration>/)
    expect(md).toMatch(/-shortest/) // named only to say: do NOT rely on it
  })
})
