import { describe, expect, it } from 'vitest'
import {
  OWNED_SHOWCASE_POSTER,
  SHOWCASE_INTAKE_START_MS,
  SHOWCASE_VARIATION_PROMPT,
  intakeHasStarted,
  pickDailyIntake,
  publishedShowcaseCard,
  SHOWCASE_IMAGE_CAP,
  showcaseCanvasPictures,
  showcaseCardResolution,
  showcasePixelSize,
  showcaseReferenceUrls,
  showcaseReviewPatch,
  showcaseStillAspect,
  showcaseStorageObjectPath,
  showcaseVideoDuration,
  showcaseCreateDuration,
  showcaseRerunPlan,
  showcaseVideoPrompt,
  fitShowcasePrompt,
  rewriteShowcaseReferences,
  suggestShowcaseTitle,
  toShowcaseDraft,
  calculateShowcaseCreditCost,
  type CommunityPost,
} from '../showcase-intake'

function video(overrides: Partial<CommunityPost> = {}): CommunityPost {
  return {
    id: 'post-1',
    job_set_type: 'seedance_2_5',
    published_at: 1_786_680_899,
    profile: { username: 'bourgeois_mean' },
    publication: { likes_count: 168 },
    params: {
      prompt: '<<<image_1>>> — Ines\nCamera settings',
      duration: 30,
      width: 1920,
      height: 1080,
      aspect_ratio: '16:9',
      generate_audio: true,
      medias: [{ role: 'image', data: { url: 'https://cdn.example/ref.png' } }],
    },
    results: { raw: { type: 'video', url: 'https://cdn.example/out.mp4' } },
    ...overrides,
  }
}

describe('showcase intake', () => {
  it('keeps one newest unseen Seedance video and keeps a 30 second post at 30', () => {
    const older = video({ id: 'older', published_at: 1_700_000_000 })
    const newer = video({ id: 'newer', published_at: 1_786_700_000 })
    const picture = video({ id: 'pic', results: { raw: { type: 'image', url: 'https://cdn.example/a.webp' } } })
    const picked = pickDailyIntake([older, picture, newer], new Set())
    expect(picked.map((draft) => draft.sourceId)).toEqual(['newer', 'older'])
    expect(picked[0]?.settings.prefillDuration).toBe(30)
    expect(pickDailyIntake([video({ id: 'long', params: { prompt: 'x', duration: 45 } })], new Set())[0]?.settings.prefillDuration).toBe(30)
    expect(picked[0]?.reviewVideoUrl).toBe('https://cdn.example/out.mp4')
    expect(pickDailyIntake([newer], new Set(['newer']))).toEqual([])
    const many = Array.from({ length: 8 }, (_, index) => video({ id: `v${index}`, published_at: 1_700_000_000 + index }))
    expect(pickDailyIntake(many, new Set())).toHaveLength(7)
  })

  it('keeps one copy when the same video is in both feeds, and still fills seven slots', () => {
    const shared = video({ id: 'shared', published_at: 1_800_000_000 })
    const rest = Array.from({ length: 7 }, (_, index) => video({ id: `v${index}`, published_at: 1_700_000_000 + index }))
    const picked = pickDailyIntake([shared, ...rest, shared], new Set())
    expect(picked.map((draft) => draft.sourceId)).toEqual(['shared', 'v6', 'v5', 'v4', 'v3', 'v2', 'v1'])
    expect(new Set(picked.map((draft) => draft.sourceId)).size).toBe(picked.length)
  })

  it('does not treat a picture as intake, and marks other video models not runnable', () => {
    expect(toShowcaseDraft(video({ results: { raw: { type: 'image', url: 'https://cdn.example/a.webp' } } }))).toBeNull()
    const other = toShowcaseDraft(video({ job_set_type: 'wan2_5_video' }))
    expect(other?.runnable).toBe(false)
    expect(other?.modelKey).toBeNull()
  })

  it('publishes a card whose preview is ours, never the source video', () => {
    const draft = toShowcaseDraft(video({ params: { ...video().params, prompt: 'x'.repeat(6000) } }))
    expect(draft?.customerPrompt).toHaveLength(5000)
    expect(draft?.prompt).toHaveLength(6000)
    expect(OWNED_SHOWCASE_POSTER.startsWith('/inspiration/')).toBe(true)
    expect(OWNED_SHOWCASE_POSTER).not.toMatch(/^https?:/)
  })

  it('builds a home card from our video and asks GPT for a different person', () => {
    expect(SHOWCASE_VARIATION_PROMPT).toMatch(/different face/i)
    expect(showcaseStillAspect('9:16')).toBe('9:16')
    expect(showcaseStillAspect('4:3')).toBe('16:9')
    expect(showcaseVideoDuration(30)).toBe(30)
    expect(showcaseVideoDuration(45)).toBe(30)
    // ENG-1296: rows imported under the old 15s cap are made at their source length.
    expect(showcaseCreateDuration({ duration: 30, prefillDuration: 15 })).toBe(30)
    expect(showcaseCreateDuration({ duration: null, prefillDuration: 9 })).toBe(9)
    expect(showcaseCreateDuration(null)).toBe(5)
    // Genjutsu follows its clip: whole seconds, capped at 30, never the Seedance clamp.
    expect(showcaseCreateDuration({ duration: 24.2, prefillDuration: 24.2 }, 'genjutsu-motion-transfer')).toBe(25)
    expect(showcaseCreateDuration({ duration: 41 }, 'genjutsu-restyle')).toBe(30)
    expect(showcaseCreateDuration({ duration: 2 }, 'genjutsu-motion-transfer')).toBe(2)
    expect(showcaseCreateDuration({ duration: 30, prefillDuration: 15 }, 'seedance-2-5')).toBe(30)
    // A 15s draft is started over. A draft already made at 30s is promoted. Seedance is always 1080p.
    expect(showcaseRerunPlan({
      modelKey: 'seedance-2-5',
      settings: { duration: 30, prefillDuration: 15 },
      draftTaskId: 'draft-15',
      requestedResolution: '720p',
    })).toEqual({ duration: 30, resolution: '1080p', restartDraft: true })
    expect(showcaseRerunPlan({
      modelKey: 'seedance-2-5',
      settings: { duration: 30, prefillDuration: 15, madeDuration: 30 },
      draftTaskId: 'draft-30',
      requestedResolution: '720p',
    })).toEqual({ duration: 30, resolution: '1080p', restartDraft: false })
    expect(showcaseRerunPlan({
      modelKey: 'seedance-2-5',
      settings: { duration: 45, prefillDuration: 30 },
      draftTaskId: null,
      requestedResolution: '1080p',
    })).toEqual({ duration: 30, resolution: '1080p', restartDraft: true })
    expect(showcaseRerunPlan({
      modelKey: 'genjutsu-motion-transfer',
      settings: { duration: 24.2 },
      draftTaskId: null,
      requestedResolution: '720p',
    })).toEqual({ duration: 25, resolution: '720p', restartDraft: false })
    const prompt = showcaseVideoPrompt('Original scene')
    expect(prompt).toMatch(/attached reference image/)
    expect(prompt).toMatch(/do not copy a name/i)
    expect(prompt).toMatch(/Original scene/)
    const draft = toShowcaseDraft(video({
      params: {
        ...video().params,
        medias: [
          { role: 'image', data: { url: 'https://cdn.example/a.png' } },
          { role: 'start_image', data: { url: 'https://cdn.example/skip.png' } },
          { role: 'image', data: { url: 'https://cdn.example/b.webp' } },
          { role: 'image', data: { url: 'http://cdn.example/nope.png' } },
        ],
      },
    }))
    expect(draft?.referenceImageUrl).toBe('https://cdn.example/a.png')
    expect(draft?.settings.referenceImageUrls).toEqual(['https://cdn.example/a.png', 'https://cdn.example/b.webp'])
    expect(showcaseReferenceUrls(null, { referenceImageUrls: draft?.settings.referenceImageUrls })).toEqual([
      'https://cdn.example/a.png',
      'https://cdn.example/b.webp',
    ])
    expect(showcaseReferenceUrls('https://cdn.example/only.png', {})).toEqual(['https://cdn.example/only.png'])
    expect(SHOWCASE_IMAGE_CAP).toBe(9)
    expect(showcaseReviewPatch({ status: 'pending', runnable: true }, 'approve')).toEqual({ status: 'generating', generation_error: null })
    expect(showcaseReviewPatch({ status: 'pending', runnable: false }, 'approve')).toBeNull()
    expect(showcaseReviewPatch({
      status: 'preview',
      runnable: true,
      draft_task_id: 'draft-1',
      owned_poster_path: 'https://cdn.example/sheet.png',
    }, 'approve-final')).toEqual({ status: 'finalizing', byteplus_task_id: null, generation_error: null })
    expect(showcaseReviewPatch({ status: 'preview', runnable: true, draft_task_id: null, owned_poster_path: 'https://cdn.example/sheet.png' }, 'approve-final')).toBeNull()
    expect(showcaseReviewPatch({ status: 'held', runnable: true }, 'rejected')?.status).toBe('rejected')
    // ENG-1521: a stuck 1080p can be closed; the patch carries no refund and keeps the vendor task id.
    expect(showcaseReviewPatch({ status: 'finalizing' }, 'rejected')).toEqual({ status: 'rejected', generation_error: null })
    expect(showcaseReviewPatch({ status: 'rejected' }, 'rejected')).toBeNull()
    expect(showcaseReviewPatch({ status: 'published' }, 'rejected')).toBeNull()
    const card = publishedShowcaseCard({
      id: 'row-1',
      title: 'yernaz',
      prompt: 'Original scene',
      settings: { duration: 9, prefillDuration: 9, width: 1080, height: 1920, aspectRatio: '9:16', resolution: '1080p', generateAudio: true },
      owned_poster_path: 'https://cdn.example/our-still.png',
      owned_video_url: 'https://cdn.example/our-video.mp4',
      source_published_at: '2026-09-09T00:00:00.000Z',
    }, 0)
    expect(card?.type).toBe('video')
    expect(card?.previewSrc).toBe('https://cdn.example/our-video.mp4')
    expect(card?.posterSrc).toBe('https://cdn.example/our-still.png')
    expect(publishedShowcaseCard({
      id: 'row-missing-poster',
      title: 'yernaz',
      prompt: 'Original scene',
      settings: { duration: 9, prefillDuration: 9, width: 1080, height: 1920, aspectRatio: '9:16', resolution: '1080p', generateAudio: true },
      owned_poster_path: '',
      owned_video_url: 'https://cdn.example/our-video.mp4',
      source_published_at: '2026-09-09T00:00:00.000Z',
    }, 2)?.posterSrc).toBe('')
    expect(card?.previewSrc).not.toContain('higgsfield')
    expect(showcaseStorageObjectPath(
      'https://example.supabase.co/storage/v1/object/public/ai_videos/user/clip-logo.mp4',
      'ai_videos',
    )).toBe('user/clip-logo.mp4')
    expect(showcaseStorageObjectPath('https://cdn.example/our-video.mp4', 'ai_videos')).toBeNull()
    expect(publishedShowcaseCard({
      id: 'row-2',
      title: 'yernaz',
      prompt: 'Original scene',
      settings: { duration: 9, prefillDuration: 9, width: 1080, height: 1920, aspectRatio: '9:16', resolution: '1080p', generateAudio: true },
      owned_poster_path: OWNED_SHOWCASE_POSTER,
      owned_video_url: null,
      source_published_at: null,
    }, 1)).toBeNull()
  })

  it('starts at 10:00 Malaysia time on 25 Sep 2026', () => {
    expect(intakeHasStarted(SHOWCASE_INTAKE_START_MS - 1)).toBe(false)
    expect(intakeHasStarted(SHOWCASE_INTAKE_START_MS)).toBe(true)
  })

  it('suggests a 2-3 word editorial title from prompt cues', () => {
    expect(suggestShowcaseTitle('Cinematic 15-second continuous handheld shot. LOCATION: a cozy daytime sushi bistro', 'jighit'))
      .toBe('Cozy Daytime Sushi')
    expect(suggestShowcaseTitle('SCENE CONTEXT A surreal scale-play performance film: on a miniature racing arena', 'yernaz'))
      .toBe('Surreal Scale-play Performance')
    expect(suggestShowcaseTitle('<<<image_1>>> — Ines\nCamera settings', 'ines_user'))
      .toBe('Ines')
    expect(suggestShowcaseTitle('', 'backup_name'))
      .toBe('backup_name')
    expect(suggestShowcaseTitle('Follow the video of the person doing dancing and boxing'))
      .toBe('Dancing Boxing')
    expect(suggestShowcaseTitle('keep Everything the same in the video just replace the face of the main dancer with the people in the image provided.', null, 'genjutsu-motion-transfer'))
      .toBe('Dancer Motion Transfer')
    expect(suggestShowcaseTitle('.', null, 'genjutsu-motion-transfer'))
      .toBe('Motion Transfer')
  })

  it('keeps number settings and a leading article out of titles (ENG-1299)', () => {
    expect(suggestShowcaseTitle('Create a 30-second first-person POV video: On a rainy evening'))
      .toBe('First-person Pov Rainy')
    expect(suggestShowcaseTitle('Prompt:\nLocation: Authentic hillside residential neighborhood in Busan'))
      .toBe('Authentic Hillside Residential')
  })

  it('rewrites Higgsfield references to the assets we send (ENG-1299)', () => {
    const prompt = 'The woman in @image_1 sits in a scene similar to @image_2. <<<image_1>>> again, moves like @Video1.'
    expect(rewriteShowcaseReferences(prompt, true))
      .toBe('The woman in @Image1 sits in a scene similar to @Image1. @Image1 again, moves like.')
    expect(rewriteShowcaseReferences(prompt, false))
      .toBe('The woman in sits in a scene similar to. again, moves like.')
    const id = '5cbfc1ae-3348-41f4-8153-30d5543ef018'
    expect(rewriteShowcaseReferences(`<<<${id}>>> eats with <<<${id.replace('5', '6')}>>>`, true, { [id]: 'girl' }))
      .toBe('girl eats with')
    const draft = toShowcaseDraft(video({ params: { prompt: `<<<${id}>>> runs`, duration: 8, reference_elements: [{ id, name: 'girl' }] } }))
    expect(draft?.settings.referenceElementNames).toEqual({ [id]: 'girl' })
  })

  it('fits a long prompt by cutting the middle so the ending survives (ENG-1299)', () => {
    const long = `Opening scene. ${'Middle detail. '.repeat(600)}No subtitles, no logo, no watermark.`
    const fitted = fitShowcasePrompt(long, 5000)
    expect(fitted.length).toBeLessThanOrEqual(5000)
    expect(fitted.startsWith('Opening scene.')).toBe(true)
    expect(fitted.endsWith('No subtitles, no logo, no watermark.')).toBe(true)
    expect(fitShowcasePrompt('short', 5000)).toBe('short')
    const sent = showcaseVideoPrompt(long)
    expect(sent.length).toBeLessThanOrEqual(5000)
    expect(sent).toMatch(/^The person on screen must match/)
    expect(sent.endsWith('no watermark.')).toBe(true)
  })

  it('calculates credit costs for showcase re-runs accurately', () => {
    // ENG-1142: Genjutsu and Seedance usage in cents
    expect(calculateShowcaseCreditCost('genjutsu-motion-transfer', 10, '1080p')).toBe(3668)
    expect(calculateShowcaseCreditCost('genjutsu-motion-transfer', 10, '720p')).toBe(1533)
    expect(calculateShowcaseCreditCost('genjutsu-object-swap', 5, '1080p')).toBe(1834)

    // Seedance 2.5: usage in cents
    expect(calculateShowcaseCreditCost('seedance-2-5', 10, '1080p')).toBe(1847)
    expect(calculateShowcaseCreditCost('seedance-2-5', 10, '720p')).toBe(572)
    // ENG-1296: 30s is double the old 15s cap, and a 45s source is charged at 30s.
    expect(calculateShowcaseCreditCost('seedance-2-5', 15, '1080p')).toBe(2770)
    expect(calculateShowcaseCreditCost('seedance-2-5', 30, '1080p')).toBe(5539)
    expect(calculateShowcaseCreditCost('seedance-2-5', 15, '480p')).toBe(546)
    expect(calculateShowcaseCreditCost('seedance-2-5', 30, '480p')).toBe(1092)
    expect(calculateShowcaseCreditCost('genjutsu-motion-transfer', 15, '1080p')).toBe(5502)
    expect(calculateShowcaseCreditCost('genjutsu-motion-transfer', 30, '1080p')).toBe(11003)
  })

  it('repairs a supabase reference url that is missing /storage/v1', () => {
    const broken = 'https://proj.supabase.co/object/public/ai-generated-images/showcase/ref.png'
    expect(showcaseReferenceUrls(broken, {})).toEqual([
      'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/showcase/ref.png',
    ])
    expect(showcaseReferenceUrls('https://cdn.example/a.png', {})).toEqual(['https://cdn.example/a.png'])
  })

  it('names the card 1080p once the master file exists and fills missing pixels', () => {
    expect(showcaseCardResolution({ status: 'preview', settings: { resolution: '480p' } })).toBe('480p')
    expect(showcaseCardResolution({ status: 'held', final_video_url: 'https://cdn.example/final.mp4', settings: { resolution: '480p' } })).toBe('1080p')
    expect(showcasePixelSize('16:9', '1080p')).toEqual({ width: 1920, height: 1080 })
    expect(showcasePixelSize('9:16', '1080p')).toEqual({ width: 1080, height: 1920 })
    expect(showcasePixelSize('1:1', '720p')).toEqual({ width: 720, height: 720 })
  })

  it('opens Power Studio on the generated sheet, not the source still', () => {
    const pictures = showcaseCanvasPictures({
      owned_poster_path: 'https://cdn.example/our-sheet.png',
      reference_image_url: 'https://cdn.example/source.png',
      settings: { referenceImageUrls: ['https://cdn.example/source.png', 'https://cdn.example/extra.png'] },
    })
    expect(pictures.sheetUrl).toBe('https://cdn.example/our-sheet.png')
    expect(pictures.extraUrls).toEqual(['https://cdn.example/source.png', 'https://cdn.example/extra.png'])
  })
})
