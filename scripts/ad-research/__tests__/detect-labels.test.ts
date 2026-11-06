import { describe, expect, it } from 'vitest'

import {
  FORMATS,
  costOf,
  coverUrlOf,
  cutsPer10s,
  extractJson,
  mediaTypeOf,
  normaliseLabels,
  paceFromCuts,
  parseSceneTimes,
  pick,
  subtitleUrlOf,
  userPrompt,
  videoUrlOf,
  vttSnippet,
} from '../detect-labels.mjs'

describe('extractJson', () => {
  it('reads plain, fenced and prose-wrapped JSON', () => {
    expect(extractJson('{"format":"motion"}')).toEqual({ format: 'motion' })
    expect(extractJson('```json\n{"format":"versus"}\n```')).toEqual({ format: 'versus' })
    expect(extractJson('Here you go: {"offer":"none"} hope that helps')).toEqual({ offer: 'none' })
  })

  it('returns null for no or broken JSON', () => {
    expect(extractJson('')).toBeNull()
    expect(extractJson('no json here')).toBeNull()
    expect(extractJson('{"format": ')).toBeNull()
  })
})

describe('pick', () => {
  it('keeps the /ads sample slugs as the format vocabulary', () => {
    for (const f of ['presenter', 'motion', 'versus', 'problem', 'reveal', 'unboxing', 'before-after']) {
      expect(FORMATS).toContain(f)
    }
  })

  it('maps the /ads display names and common synonyms onto slugs', () => {
    expect(normaliseLabels({ format: 'Presenter testimonial' }).format).toBe('presenter')
    expect(normaliseLabels({ format: 'Us vs them' }).format).toBe('versus')
    expect(normaliseLabels({ format: 'Product motion' }).format).toBe('motion')
    expect(pick('Us vs them', FORMATS, { 'us-vs-them': 'versus' })).toBe('versus')
    expect(normaliseLabels({ format: 'Problem → solution' }).format).toBe('problem')
    expect(normaliseLabels({ format: 'Before / after' }).format).toBe('before-after')
    expect(normaliseLabels({ format: 'Talking head' }).format).toBe('talking-head')
    expect(normaliseLabels({ format: 'UGC' }).format).toBe('ugc-creator')
  })

  it("labels Fish's pov and texture templates as formats", () => {
    expect(FORMATS).toEqual(expect.arrayContaining(['pov', 'texture']))
    expect(normaliseLabels({ format: 'POV' }).format).toBe('pov')
    expect(normaliseLabels({ format: 'Point of view' }).format).toBe('pov')
    expect(normaliseLabels({ format: 'Texture' }).format).toBe('texture')
    expect(normaliseLabels({ format: 'Texture macro' }).format).toBe('texture')
    expect(normaliseLabels({ format: 'ASMR' }).format).toBe('texture')
    // The hook type keeps its own pov, separate from the format.
    expect(normaliseLabels({ hook: { type: 'pov' }, format: 'texture' }).hook.type).toBe('pov')
  })

  it('falls back for unknown values', () => {
    expect(normaliseLabels({ format: 'interpretive dance' }).format).toBe('other')
    expect(normaliseLabels({ hook: { type: 'mystery' } }).hook.type).toBe('other')
    expect(normaliseLabels({ offer: 'vibes' }).offer).toBe('none')
  })
})

describe('pace', () => {
  it('bands cuts per 10 seconds', () => {
    expect(paceFromCuts(0.5)).toBe('slow')
    expect(paceFromCuts(2)).toBe('medium')
    expect(paceFromCuts(6)).toBe('fast')
    expect(paceFromCuts(null)).toBeNull()
  })

  it('counts scene cuts from ffmpeg showinfo output', () => {
    const stderr = [
      '[Parsed_showinfo_2 @ 0x1] n:   0 pts:   1 pts_time:0.1 duration:1',
      '[Parsed_showinfo_2 @ 0x1] n:   1 pts:  30 pts_time:3.0 duration:1',
      '[Parsed_showinfo_2 @ 0x1] n:   2 pts:  60 pts_time:6.5 duration:1',
    ].join('\n')
    const times = parseSceneTimes(stderr)
    expect(times).toEqual([0.1, 3, 6.5])
    // The cut at 0.1 s is the first frame, not a cut.
    expect(cutsPer10s(times, 10)).toBe(2)
    expect(cutsPer10s(times, 0)).toBeNull()
  })

  it('prefers the measured pace over the model guess', () => {
    const l = normaliseLabels({ pace: 'slow' }, { lengthSeconds: 15, cutsPer10s: 7 })
    expect(l.pace).toBe('fast')
    expect(l.paceMeasured).toBe(true)
    const guessed = normaliseLabels({ pace: 'Medium' }, {})
    expect(guessed.pace).toBe('medium')
    expect(guessed.paceMeasured).toBe(false)
    // From a still, the model cannot see cuts.
    expect(normaliseLabels({ pace: 'fast' }, {}, 'image').pace).toBeNull()
  })
})

describe('normaliseLabels', () => {
  const answer = {
    hook: { description: 'A woman holds up a jar: "my barrier was broken"', type: 'Problem' },
    format: 'presenter',
    lengthSeconds: 40,
    pace: 'fast',
    offer: 'Sale',
    trend: "don't skip this step",
    confidence: 0.85,
  }

  it('returns the full label shape', () => {
    expect(normaliseLabels(answer, { lengthSeconds: 31, cutsPer10s: 3.2 })).toEqual({
      hook: { description: 'A woman holds up a jar: "my barrier was broken"', type: 'problem' },
      mediaType: null,
      format: 'presenter',
      lengthSeconds: 31,
      pace: 'medium',
      paceMeasured: true,
      cutsPer10s: 3.2,
      offer: 'sale-discount',
      trend: "don't skip this step",
      confidence: 0.85,
      analysedFrom: 'video',
    })
  })

  it('turns empty trend words into null', () => {
    for (const t of ['none', 'null', 'N/A', '', 'No trend.']) {
      expect(normaliseLabels({ ...answer, trend: t }).trend).toBeNull()
    }
    expect(normaliseLabels({ ...answer, trend: null }).trend).toBeNull()
  })

  it('uses the model length only when nothing was measured', () => {
    expect(normaliseLabels(answer, {}).lengthSeconds).toBe(40)
    expect(normaliseLabels({ ...answer, lengthSeconds: 'long' }, {}).lengthSeconds).toBeNull()
    expect(normaliseLabels(answer, { lengthSeconds: 34.643 }).lengthSeconds).toBe(35)
    expect(normaliseLabels({ ...answer, lengthSeconds: 0 }, { lengthSeconds: 0 }).lengthSeconds).toBeNull()
  })

  it('reads percent confidence and caps it without video', () => {
    expect(normaliseLabels({ ...answer, confidence: 90 }).confidence).toBe(0.9)
    expect(normaliseLabels(answer, {}, 'image').confidence).toBe(0.6)
    expect(normaliseLabels(answer, {}, 'text').confidence).toBe(0.4)
    expect(normaliseLabels({ ...answer, confidence: 'high' }).confidence).toBe(0.5)
  })

  it('survives a null answer', () => {
    const l = normaliseLabels(null, {})
    expect(l.format).toBe('other')
    expect(l.offer).toBe('none')
    expect(l.hook).toEqual({ description: null, type: 'other' })
  })
})

describe('costOf', () => {
  it('prefers the reported cost, else prices the tokens', () => {
    expect(costOf({ cost: 0.0123, prompt_tokens: 1 }, { prompt: 1, completion: 1 })).toBe(0.0123)
    expect(costOf({ prompt_tokens: 1000, completion_tokens: 100 }, { prompt: 0.000002, completion: 0.00001 })).toBeCloseTo(0.003)
    expect(costOf(undefined, { prompt: 1, completion: 1 })).toBe(0)
  })
})

describe('row helpers', () => {
  it('finds the video file or a still for each pulled row shape', () => {
    expect(videoUrlOf({ videoUrl: 'https://video.fbcdn.net/a.mp4' })).toBe('https://video.fbcdn.net/a.mp4')
    expect(videoUrlOf({ link: 'https://www.tiktok.com/@a/video/1', raw: {} })).toBeNull()
    expect(videoUrlOf({ videoUrl: 'http://insecure/a.mp4' })).toBeNull()
    expect(coverUrlOf({ raw: { videoMeta: { coverUrl: 'https://p16.tiktokcdn.com/c.jpg' } } })).toBe('https://p16.tiktokcdn.com/c.jpg')
    expect(coverUrlOf({ raw: { snapshot: { images: [{ originalImageUrl: 'https://scontent/i.jpg' }] } } })).toBe('https://scontent/i.jpg')
  })

  it('puts the caption and measured length into the prompt', () => {
    const p = userPrompt({ source: 'meta_ad_library', text: 'Gingerdead is back', callToAction: 'Shop now', lengthSeconds: 99 }, { lengthSeconds: 12 })
    expect(p).toContain('Gingerdead is back')
    expect(p).toContain('"lengthSeconds": 12')
  })
})

describe('TikTok transcript', () => {
  it('turns WebVTT into timestamped lines', () => {
    const vtt = 'WEBVTT\n\n\n00:00:02.620 --> 00:00:05.000\nIs this the camera?\n\n00:01:05.180 --> 00:01:06.360\nOkay, I am ready.\n'
    expect(vttSnippet(vtt)).toBe('[2s] Is this the camera?\n[65s] Okay, I am ready.')
    expect(vttSnippet('WEBVTT\n')).toBeNull()
    expect(vttSnippet(vtt, 10)).toHaveLength(10)
  })

  it('only takes subtitle links from TikTok CDN hosts, English first', () => {
    const row = { raw: { videoMeta: { subtitleLinks: [
      { language: 'spa-ES', downloadLink: 'https://v16-webapp.tiktokcdn-eu.com/es' },
      { language: 'eng-US', downloadLink: 'https://v16-webapp.tiktokcdn-eu.com/en' },
    ] } } }
    expect(subtitleUrlOf(row)).toBe('https://v16-webapp.tiktokcdn-eu.com/en')
    expect(subtitleUrlOf({ raw: { videoMeta: { subtitleLinks: [{ downloadLink: 'https://evil.example/x' }] } } })).toBeNull()
    expect(subtitleUrlOf({})).toBeNull()
  })

  it('tells the model when it only sees a still', () => {
    const video = userPrompt({ source: 'tiktok_trending_post', text: 'hi', raw: {} }, {}, { transcript: '[0s] hello', stillOnly: true })
    expect(video).toContain('only the cover frame plus the speech transcript')
    const show = userPrompt({ source: 'tiktok_competitor_profile', text: 'hi', raw: { isSlideshow: true } }, {}, { stillOnly: true })
    expect(show).toContain('"mediaType": "PHOTO SLIDESHOW"')
    expect(show).toContain('photo slideshow; you see its first image')
  })
})

describe('mediaType', () => {
  it('uses the pulled field, else classifies the raw row like pull.mjs', () => {
    expect(mediaTypeOf({ mediaType: 'IMAGE', videoUrl: 'https://x/a.mp4' })).toBe('IMAGE')
    expect(mediaTypeOf({ source: 'tiktok_competitor_profile', raw: { isSlideshow: true } })).toBe('PHOTO SLIDESHOW')
    expect(mediaTypeOf({ source: 'tiktok_trending_post', raw: {} })).toBe('VIDEO')
    expect(mediaTypeOf({ source: 'meta_ad_library', videoUrl: 'https://video.fbcdn.net/a.mp4', raw: { snapshot: {} } })).toBe('VIDEO')
    expect(mediaTypeOf({ source: 'meta_ad_library', raw: { snapshot: { images: [{}] } } })).toBe('IMAGE')
    expect(mediaTypeOf({ source: 'meta_ad_library', raw: { snapshot: {} } })).toBeNull()
  })

  it('has no pace for images and slideshows, and no length for images', () => {
    const img = normaliseLabels({ pace: 'fast', lengthSeconds: 10 }, { cutsPer10s: 6 }, 'image', 'IMAGE')
    expect(img).toMatchObject({ mediaType: 'IMAGE', pace: null, paceMeasured: false, lengthSeconds: null })
    const show = normaliseLabels({}, { lengthSeconds: 12 }, 'image', 'PHOTO SLIDESHOW')
    expect(show).toMatchObject({ pace: null, lengthSeconds: 12 })
  })
})
