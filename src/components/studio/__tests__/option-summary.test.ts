/**
 * ENG-833 — the settings line on job cards. A Kling job with a reference clip makes no new sound (the
 * clip's own can carry over), so its line says so rather than repeating the saved Sound setting.
 */
import { describe, expect, it } from 'vitest'
import type { StudioAssetKind, StudioAssetView, StudioJobView } from '@/lib/studio/types'
import { optionSummary } from '../ProgressCard'

function asset(id: string, kind: StudioAssetKind): StudioAssetView {
  return { id, kind, source: 'upload', sourceUrl: null, linkTitle: null, url: '', thumbnailUrl: null, width: null, height: null, durationSeconds: kind === 'image' ? null : 5, bytes: null, mimeType: kind === 'video' ? 'video/mp4' : 'image/png' }
}

function job(options: StudioJobView['options'], refs: StudioAssetView[] = []): StudioJobView {
  return {
    id: 'j',
    createdBy: 'u',
    creatorName: 'A',
    kind: 'video',
    modelId: 'kling-3.0',
    modelTitle: 'Kling 3.0',
    endpoint: 'kling-3.0',
    prompt: 'p',
    promptOriginal: null,
    options,
    inputs: refs.map((a) => ({ assetId: a.id, role: 'reference' })),
    status: 'ready',
    errorMessage: null,
    costEstimateUsd: 0.35,
    createdAt: '2026-09-26T00:00:00Z',
    submittedAt: null,
    completedAt: null,
    viewedAt: null,
    queuePosition: null,
    etaSeconds: null,
    assets: [],
    extensionPart: null,
    inputAssets: refs,
  }
}

describe('optionSummary', () => {
  it('shows the sound setting for an ordinary Kling job', () => {
    expect(optionSummary(job({ aspect_ratio: '16:9', duration: 5, sound: 'on' }))).toBe('16:9 · 5 s · sound')
    expect(optionSummary(job({ aspect_ratio: '16:9', duration: 5, sound: 'off' }))).toBe('16:9 · 5 s')
  })

  it('says a clip job’s sound is the clip’s when it is kept (ENG-833, ENG-838)', () => {
    // Sound off saves it silent (ENG-838): no sound to name.
    expect(optionSummary(job({ aspect_ratio: '16:9', duration: 5, sound: 'off' }, [asset('v', 'video')]))).toBe('16:9 · 5 s')
    expect(optionSummary(job({ aspect_ratio: '16:9', duration: 5, sound: 'on' }, [asset('v', 'video'), asset('p', 'image')]))).toBe('16:9 · 5 s · clip’s sound')
    // Pictures alone are not a clip.
    expect(optionSummary(job({ aspect_ratio: '16:9', duration: 5, sound: 'on' }, [asset('p', 'image')]))).toBe('16:9 · 5 s · sound')
  })
})

describe('optionSummary for Motion Control (ENG-834)', () => {
  it('says the video’s sound is kept, and when the person faces like the picture', () => {
    const mc = { ...job({ character_orientation: 'image', keep_original_sound: 'yes', pro: false }), modelId: 'kling-3.0-motion', modelTitle: 'Kling Motion Control' }
    expect(optionSummary(mc)).toBe('video’s sound · faces like the picture')
    expect(optionSummary({ ...mc, options: { character_orientation: 'video', keep_original_sound: 'no', pro: true } })).toBe('pro')
  })
})
