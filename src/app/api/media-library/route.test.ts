import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { getUser, from, serviceFrom, createSignedUrls, storageFrom } = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), serviceFrom: vi.fn(), createSignedUrls: vi.fn(), storageFrom: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, from }),
  createServiceClient: async () => ({ from: serviceFrom, storage: { from: (bucket: string) => { storageFrom(bucket); return { createSignedUrls } } } }),
}))
import { GET } from './route'

function request(path = ''): NextRequest { return new NextRequest(`http://localhost/api/media-library${path}`) }
function chain(data: unknown[]) {
  const api: any = { select: vi.fn(() => api), eq: vi.fn(() => api), neq: vi.fn(() => api), is: vi.fn(() => api), not: vi.fn(() => api), or: vi.fn(() => api), order: vi.fn(() => api), limit: vi.fn(async () => ({ data, error: null })), in: vi.fn(async () => ({ data: [], error: null })) }
  return api
}
beforeEach(() => { vi.clearAllMocks(); getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null }); createSignedUrls.mockResolvedValue({ data: [{ path: 'publisher-1/voice.mp3', signedUrl: 'https://signed.example/voice.mp3' }] }) })
beforeEach(() => {
  vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'false')
  serviceFrom.mockImplementation(() => chain([]))
})
describe('GET /api/media-library', () => {
  it('starts image and video signing before either batch completes', async () => {
    const imagePath = 'publisher-1/image.png'
    const videoPath = 'publisher-1/video.mp4'
    const row = { publisher_id: 'publisher-1', created_at: '2026-09-24T00:00:00Z', status: 'completed', prompt: 'Preview' }
    from.mockImplementation((table: string) => chain(table === 'ai_image_generations'
      ? [{ ...row, id: '11111111-1111-4111-8111-111111111111', storage_path: imagePath }]
      : table === 'ai_video_generations'
        ? [{ ...row, id: '22222222-2222-4222-8222-222222222222', storage_path: videoPath }]
        : []))
    const started: string[] = []
    let releaseFirst!: () => void
    const firstBatch = new Promise<void>(resolve => { releaseFirst = resolve })
    createSignedUrls.mockImplementation(async (paths: string[]) => {
      started.push(paths[0])
      if (paths[0] === imagePath) await firstBatch
      return { data: paths.map(path => ({ path, signedUrl: `https://signed.example/${path}` })), error: null }
    })
    const pending = GET(request())
    try {
      await vi.waitFor(() => expect(started).toEqual([imagePath, videoPath]), { timeout: 200 })
    } finally {
      releaseFirst()
      await pending
    }
    const body = await (await pending).json()
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'image', mediaUrl: `https://signed.example/${imagePath}` }),
      expect.objectContaining({ type: 'video', mediaUrl: `https://signed.example/${videoPath}` }),
    ]))
    expect(createSignedUrls).toHaveBeenCalledWith([imagePath, `${imagePath}.thumb.webp`], 600)
    expect(createSignedUrls).toHaveBeenCalledWith([videoPath], 3600)
  })

  it('starts Music, Sound Scene and Voice signing independently', async () => {
    vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true')
    const id = '11111111-1111-4111-8111-111111111111'
    const musicPath = `publisher-1/music/${id}/output.mp3`
    const scenePath = `publisher-1/generations/${id}/output.mp3`
    const voicePath = 'publisher-1/voice.mp3'
    const row = { id, publisher_id: 'publisher-1', created_at: '2026-09-24T00:00:00Z', status: 'completed' }
    from.mockImplementation((table: string) => chain(table === 'ai_voice_generations' ? [{ ...row, input_text: 'Voice', storage_path: voicePath }] : []))
    serviceFrom.mockImplementation((table: string) => chain(table === 'music_generations'
      ? [{ ...row, brief: 'Music', output_path: musicPath }]
      : table === 'audio_scene_generations' ? [{ ...row, prompt: 'Rain', output_path: scenePath }] : []))
    const started: string[] = []
    let releaseFirst!: () => void
    const firstBatch = new Promise<void>(resolve => { releaseFirst = resolve })
    createSignedUrls.mockImplementation(async (paths: string[]) => {
      started.push(paths[0])
      if (paths[0] === musicPath) await firstBatch
      return { data: paths.map(path => ({ path, signedUrl: `https://signed.example/${path}` })), error: null }
    })
    const pending = GET(request('?type=voice'))
    try {
      await vi.waitFor(() => expect(started).toEqual([musicPath, scenePath, voicePath]), { timeout: 200 })
    } finally {
      releaseFirst()
      await pending
    }
    const body = await (await pending).json()
    expect(body.items.map((item: { mediaUrl: string }) => item.mediaUrl).sort()).toEqual(
      [musicPath, scenePath, voicePath].map(path => `https://signed.example/${path}`).sort(),
    )
    for (const path of [musicPath, scenePath, voicePath]) expect(createSignedUrls).toHaveBeenCalledWith([path], 3600)
  })

  it('lists completed owned Music with exact-path signed MP3 even when creation is disabled', async () => {
    vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'false')
    const id = '11111111-1111-4111-8111-111111111111'
    const path = `publisher-1/music/${id}/output.mp3`
    const music = chain([{ id, publisher_id: 'publisher-1', brief: 'Gentle piano', track_type: 'background', length: 'clip', created_at: '2026-09-24T00:00:00Z', status: 'completed', output_path: path, output_duration_sec: 30, credits_charged: 1, generated_lyrics: null, provided_lyrics: null, model: 'lyria-3-clip-preview' }])
    from.mockImplementation(() => chain([]))
    serviceFrom.mockImplementation((table: string) => table === 'music_generations' ? music : chain([]))
    createSignedUrls.mockResolvedValue({ data: [{ path, signedUrl: 'https://signed.example/music.mp3' }] })
    const body = await (await GET(request('?type=voice'))).json()
    expect(music.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(body.items).toEqual([expect.objectContaining({ key: `voice:music:${id}`, mediaUrl: 'https://signed.example/music.mp3' })])
    expect(createSignedUrls).toHaveBeenCalledWith([path], 3600)
    expect(JSON.stringify(body)).not.toContain(path)
  })

  it('never signs a Music output path that differs from the owner and generation coordinate', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    from.mockImplementation(() => chain([]))
    serviceFrom.mockImplementation((table: string) => table === 'music_generations' ? chain([{ id, publisher_id: 'publisher-1', brief: 'Piano', created_at: '2026-09-24T00:00:00Z', status: 'completed', output_path: 'other-user/music/track/output.mp3' }]) : chain([]))
    const body = await (await GET(request('?type=voice'))).json()
    expect(body.items[0].mediaUrl).toBeNull()
    expect(createSignedUrls).not.toHaveBeenCalled()
  })
  it('drops a foreign Music row even if a service query returns one', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    from.mockImplementation(() => chain([]))
    serviceFrom.mockImplementation((table: string) => table === 'music_generations' ? chain([{ id, publisher_id: 'other-user', brief: 'Private', created_at: '2026-09-24T00:00:00Z', status: 'completed', output_path: `other-user/music/${id}/output.mp3` }]) : chain([]))
    const body = await (await GET(request('?type=voice'))).json()
    expect(body.items).toEqual([])
    expect(createSignedUrls).not.toHaveBeenCalled()
  })
  it('continues mixed Audio pages containing Music and Voiceover without changing the cursor shape', async () => {
    const musicId = '11111111-1111-4111-8111-111111111111'
    const voiceId = '22222222-2222-4222-8222-222222222222'
    const music = chain([{ id: musicId, publisher_id: 'publisher-1', brief: 'Music', created_at: '2026-09-24T00:00:00Z', status: 'completed', output_path: null }])
    const voice = chain([{ id: voiceId, input_text: 'Voice', created_at: '2026-09-23T00:00:00Z', status: 'completed', storage_path: null }])
    from.mockImplementation((table: string) => table === 'ai_voice_generations' ? voice : chain([]))
    serviceFrom.mockImplementation((table: string) => table === 'music_generations' ? music : chain([]))
    const one = await (await GET(request('?type=voice&limit=1'))).json()
    expect(one.items[0].key).toBe(`voice:music:${musicId}`)
    expect(one.nextCursor).toEqual(expect.any(String))
    expect(JSON.parse(Buffer.from(one.nextCursor, 'base64url').toString()).positions).toHaveProperty('voice')
  })
  it('queries owned completed scenes despite authenticated column grants and signs their private output', async () => {
    vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true')
    const scene = chain([{ id: '11111111-1111-4111-8111-111111111111', prompt: 'Rain', created_at: '2026-09-15T00:00:00Z', status: 'completed', output_path: 'publisher-1/generations/11111111-1111-4111-8111-111111111111/output.mp3', output_duration_sec: 32, requested_duration_sec: 31, credits_charged: 2, credits_refunded: false, model: 'seed-audio-1.0' }])
    from.mockImplementation((table: string) => {
      const query = chain([])
      if (table === 'audio_scene_generations') {
        query.limit.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for column output_path' } })
      }
      return query
    })
    serviceFrom.mockImplementation((table: string) => table === 'audio_scene_generations' ? scene : chain([]))
    createSignedUrls.mockResolvedValue({ data: [{ path: 'publisher-1/generations/11111111-1111-4111-8111-111111111111/output.mp3', signedUrl: 'https://signed.example/scene.mp3' }] })
    const response = await GET(request('?type=voice'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({ type: 'voice', audioSourceKind: 'sound-scene', key: 'voice:sound-scene:11111111-1111-4111-8111-111111111111', mediaUrl: 'https://signed.example/scene.mp3' })
    expect(scene.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(scene.eq).toHaveBeenCalledWith('status', 'completed')
    expect(serviceFrom).toHaveBeenCalledWith('audio_scene_generations')
    expect(from).not.toHaveBeenCalledWith('audio_scene_generations')
    expect(storageFrom).toHaveBeenCalledWith('audio-scenes')
    expect(createSignedUrls).toHaveBeenCalledWith(['publisher-1/generations/11111111-1111-4111-8111-111111111111/output.mp3'], 3600)
    expect(JSON.stringify(body)).not.toMatch(/storage_path|output_path|publisher-1\/generations/)
  })
  it('does not query Sound Scenes when their feature gate is disabled', async () => {
    from.mockImplementation(() => chain([]))
    expect((await GET(request('?type=voice'))).status).toBe(200)
    expect(from).not.toHaveBeenCalledWith('audio_scene_generations')
    expect(serviceFrom).not.toHaveBeenCalledWith('audio_scene_generations')
  })
  it('rejects unauthenticated callers', async () => { getUser.mockResolvedValue({ data: { user: null }, error: null }); expect((await GET(request())).status).toBe(401) })
  it('rejects an invalid cursor before querying', async () => { expect((await GET(request('?cursor=bad'))).status).toBe(400); expect(from).not.toHaveBeenCalled() })
  it('keeps retired media sources in the archive and signs private voice paths', async () => {
    const image = chain([]), video = chain([]), avatar = chain([]), voice = chain([{ id: '11111111-1111-4111-8111-111111111111', input_text: 'Voice', created_at: '2026-08-01T00:00:00Z', status: 'completed', storage_path: 'publisher-1/voice.mp3', duration_sec: 2, credits_refunded: false, model: 'm' }]), story = chain([]), reel = chain([]), metadata = chain([])
    from.mockImplementation((table: string) => ({ audio_scene_generations: chain([]), ai_image_generations: image, ai_video_generations: video, ai_avatar_generations: avatar, ai_voice_generations: voice, story_scenes: story, ugc_reels: reel, media_asset_metadata: metadata }[table]))
    const body = await (await GET(request())).json()
    expect(image.is).toHaveBeenCalledWith('deleted_at', null)
    expect(image.is).not.toHaveBeenCalledWith('source', null)
    expect(video.is).not.toHaveBeenCalledWith('source', null)
    expect(createSignedUrls).toHaveBeenCalledWith(['publisher-1/voice.mp3'], 3600); expect(body.items[0].mediaUrl).toBe('https://signed.example/voice.mp3')
  })
  it('excludes failed creations from every media source before pagination', async () => {
    const image = chain([]), video = chain([]), avatar = chain([]), voice = chain([]), story = chain([]), reel = chain([]), metadata = chain([])
    from.mockImplementation((table: string) => ({ audio_scene_generations: chain([]), ai_image_generations: image, ai_video_generations: video, ai_avatar_generations: avatar, ai_voice_generations: voice, story_scenes: story, ugc_reels: reel, media_asset_metadata: metadata }[table]))

    await GET(request())

    expect(image.neq).toHaveBeenCalledWith('status', 'failed')
    expect(video.neq).toHaveBeenCalledWith('status', 'failed')
    // ENG-1308: nothing updates AI Avatar rows any more, so the Library lists finished ones only.
    expect(avatar.eq).toHaveBeenCalledWith('status', 'completed')
    expect(voice.neq).toHaveBeenCalledWith('status', 'failed')
    expect(story.neq).toHaveBeenCalledWith('narration_status', 'failed')
    expect(reel.neq).toHaveBeenCalledWith('status', 'failed')
  })
  it('continues all interleaved media with source-local cursor positions and no omissions', async () => {
    const row = (id: string, created_at: string) => ({ id, prompt: id, created_at, status: 'completed', image_url: `${id}.png`, model: 'm' })
    const firstImage = chain([row('11111111-1111-4111-8111-111111111111', '2026-08-06T00:00:00Z'), row('11111111-1111-4111-8111-111111111112', '2026-08-04T00:00:00Z')])
    const firstVideo = chain([row('22222222-2222-4222-8222-222222222221', '2026-08-05T00:00:00Z'), row('22222222-2222-4222-8222-222222222222', '2026-08-03T00:00:00Z')])
    const first = { image: firstImage, video: firstVideo, avatar: chain([]), voice: chain([]), story: chain([]), reel: chain([]), metadata: chain([]) }
    const secondImage = chain([row('11111111-1111-4111-8111-111111111112', '2026-08-04T00:00:00Z')])
    const secondVideo = chain([row('22222222-2222-4222-8222-222222222222', '2026-08-03T00:00:00Z')])
    const second = { image: secondImage, video: secondVideo, avatar: chain([]), voice: chain([]), story: chain([]), reel: chain([]), metadata: chain([]) }
    let page = 0
    from.mockImplementation((table: string) => {
      const current = page === 0 ? first : second
      return ({ audio_scene_generations: chain([]), ai_image_generations: current.image, ai_video_generations: current.video, ai_avatar_generations: current.avatar, ai_voice_generations: current.voice, story_scenes: current.story, ugc_reels: current.reel, media_asset_metadata: current.metadata } as Record<string, any>)[table]
    })
    const one = await (await GET(request('?limit=2'))).json(); page = 1
    const two = await (await GET(request(`?limit=2&cursor=${one.nextCursor}`))).json()
    const keys = [...one.items, ...two.items].map(item => item.key)
    expect(one.nextCursor).toEqual(expect.any(String)); expect(two.nextCursor).toBeNull()
    expect(firstImage.or).toHaveBeenCalledTimes(0); expect(firstVideo.or).toHaveBeenCalledTimes(0)
    expect(secondImage.or).toHaveBeenCalledWith('created_at.lt.2026-08-06T00:00:00Z,and(created_at.eq.2026-08-06T00:00:00Z,id.lt.11111111-1111-4111-8111-111111111111)')
    expect(secondVideo.or).toHaveBeenCalledWith('created_at.lt.2026-08-05T00:00:00Z,and(created_at.eq.2026-08-05T00:00:00Z,id.lt.22222222-2222-4222-8222-222222222221)')
    expect(keys).toEqual([
      'image:11111111-1111-4111-8111-111111111111', 'video:22222222-2222-4222-8222-222222222221',
      'image:11111111-1111-4111-8111-111111111112', 'video:22222222-2222-4222-8222-222222222222',
    ])
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('round-trips PostgREST +00:00 timestamps in load-more cursors', async () => {
    const row = (id: string, created_at: string) => ({ id, prompt: id, created_at, status: 'completed', image_url: `${id}.png`, model: 'm' })
    const firstImage = chain([row('11111111-1111-4111-8111-111111111111', '2026-08-06T00:00:00.123456+00:00'), row('11111111-1111-4111-8111-111111111112', '2026-08-04T00:00:00+00:00')])
    const secondImage = chain([row('11111111-1111-4111-8111-111111111112', '2026-08-04T00:00:00+00:00')])
    let page = 0
    from.mockImplementation((table: string) => ({
      ai_image_generations: page === 0 ? firstImage : secondImage,
      media_asset_metadata: chain([]),
    } as Record<string, any>)[table])
    const one = await (await GET(request('?type=image&limit=1'))).json()
    page = 1
    const two = await GET(request(`?type=image&limit=1&cursor=${one.nextCursor}`))
    expect(one.items[0].createdAt).toBe('2026-08-06T00:00:00.123456Z')
    expect(two.status).toBe(200)
    expect((await two.json()).items.map((item: { id: string }) => item.id)).toEqual(['11111111-1111-4111-8111-111111111112'])
    expect(secondImage.or).toHaveBeenCalledWith('created_at.lt.2026-08-06T00:00:00.123456Z,and(created_at.eq.2026-08-06T00:00:00.123456Z,id.lt.11111111-1111-4111-8111-111111111111)')
  })
  it('returns an empty favourite page with a continuation cursor', async () => {
    const row = (id: string, created_at: string) => ({ id, prompt: id, created_at, status: 'completed', image_url: `${id}.png`, model: 'm' })
    const image = chain([row('11111111-1111-4111-8111-111111111111', '2026-08-06T00:00:00Z'), row('11111111-1111-4111-8111-111111111112', '2026-08-04T00:00:00Z')])
    from.mockImplementation((table: string) => ({ audio_scene_generations: chain([]), ai_image_generations: image, media_asset_metadata: chain([]) } as Record<string, any>)[table])
    const body = await (await GET(request('?type=image&favorite=true&limit=1'))).json()
    expect(body.items).toEqual([])
    expect(body.nextCursor).toEqual(expect.any(String))
  })
})

describe('creator social library query boundaries', () => {
  it.each(['drafts', 'posted', 'not-posted'])('applies the %s filter to owner-scoped completed personal generations before pagination', async filter => {
    vi.stubEnv('NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'true')
    const video = chain([])
    from.mockImplementation((table: string) => table === 'ai_video_generations' ? video : chain([]))
    expect((await GET(request(`?social=${filter}`))).status).toBe(200)
    expect(video.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(video.eq).toHaveBeenCalledWith('status', 'completed')
    expect(video.is).toHaveBeenCalledWith('client_workspace_id', null)
    expect(video.or).toHaveBeenCalledWith('seedance_draft_role.is.null,seedance_draft_role.neq.preview')
    expect(from).not.toHaveBeenCalledWith('ai_avatar_generations')
    expect(from).not.toHaveBeenCalledWith('ai_image_generations')
    const selection = video.select.mock.calls[0][0] as string
    expect(selection).toContain('creator_video_social_posts(platform,status,url)')
    expect(selection).not.toContain('payload')
    if (filter === 'drafts') expect(video.not).toHaveBeenCalledWith('creator_video_social_drafts', 'is', null)
    else {
      expect(video.eq).toHaveBeenCalledWith('social_match.status', 'completed')
      expect(selection).toContain(filter === 'posted' ? 'social_match:creator_video_social_posts!inner(generation_id)' : 'social_match:creator_video_social_posts(generation_id)')
      if (filter === 'not-posted') expect(video.is).toHaveBeenCalledWith('social_match', null)
    }
  })
  it('never touches new social relations when the feature is off', async () => {
    vi.stubEnv('NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'false')
    const video = chain([])
    from.mockImplementation((table: string) => table === 'ai_video_generations' ? video : chain([]))
    expect((await GET(request('?type=video&social=posted'))).status).toBe(200)
    expect(video.select.mock.calls[0][0]).not.toContain('creator_video_social')
    expect(video.eq).not.toHaveBeenCalledWith('status', 'completed')
    expect(from).toHaveBeenCalledWith('ai_avatar_generations')
  })
  it('a social filter combined with images does not leak unrelated media', async () => {
    vi.stubEnv('NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'true')
    from.mockImplementation(() => chain([]))
    const body = await (await GET(request('?type=image&social=drafts'))).json()
    expect(body.items).toEqual([]); expect(from).not.toHaveBeenCalled()
  })
})
