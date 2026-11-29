// @vitest-environment node
/**
 * ENG-1279 (Q2) — a photo page's photo is checked against its story before the plan is shown:
 * the best passing photo is used, a watermarked one never, and none passing leaves the page as text.
 */
import { describe, expect, it, vi } from 'vitest'

import { deskPick, pickPastedPostPhoto, pickStoryPhoto, STORY_PHOTO_ID } from '../styled-photo'

const service = (image: string | null) => ({
  from: () => {
    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = () => chain
    chain.maybeSingle = async () => ({ data: image ? { image_scrape_url: image } : null, error: null })
    return chain
  },
}) as never

const score = (candidateId: string, totalScore: number) => ({ slidePosition: 1, candidateId, totalScore, semanticRelevance: totalScore, entityMatch: 0.5, sameEvent: true, reasonCodes: [] })
const analysis = (candidateId: string, extra: Record<string, unknown> = {}) => ({ candidateId, visualSummary: `Photo ${candidateId}.`, subjects: [], entities: [], depictsIdentifiablePeople: false, ...extra })
const sources = [{ url: 'https://dnb.no/news/1', source_name: 'dnb.no' }, { url: 'https://reuters.com/x', source_name: 'Reuters' }]
const resolveSources = vi.fn(async () => [{ imageUrl: 'https://reuters.com/photo.jpg', sourceUrl: 'https://reuters.com/x', sourceName: 'Reuters' }])
/** A sharp, large photo, measured at the style's photo box. */
const big = { width: 2400, height: 1600, dhash: 'f0', sharpness: 400, window: { width: 1080, height: 720 }, coverScale: 0.45 }
/** The photo desk, as the matcher's answer over the candidates it was given (plus any it found), each measured. */
const deskOf = (match: () => Promise<unknown>, found: Array<Record<string, unknown>> = [], measure: (id: string) => object = () => big) => vi.fn(async (params: { verifiedCandidates: Array<{ id: string }> }) => {
  const candidates = [...params.verifiedCandidates, ...found] as Array<{ id: string }>
  return { imageMatch: await match(), candidates, measured: new Map(candidates.map((c) => [c.id, { bytes: Buffer.alloc(0), measurement: measure(c.id) }])) }
})

describe('a photo checked against its story', () => {
  it('takes the matcher\'s own pick (its subject, watermark and threshold gates applied), and says what it shows', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis(STORY_PHOTO_ID, { watermarked: true }), analysis('source-1')], scores: [score(STORY_PHOTO_ID, 0.9), score('source-1', 0.7)], gateResults: [], assignments: [{ ...score('source-1', 0.7), candidate: {} }] }))
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/top5.jpg'), newsId: 'n1', headline: 'DNB beats forecasts', body: 'Profit rose.', sources, deps: { desk: deskOf(match) as never, resolveSources } })
    expect(picked.photo).toEqual({ url: 'https://reuters.com/photo.jpg', sourceUrl: 'https://reuters.com/x', sourceName: 'Reuters', shows: 'Photo source-1.' })

  })

  it('never an http photo (the plan card could not show it): the desk searches without it', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [], scores: [], gateResults: [], assignments: [] }))
    const desk = deskOf(match)
    const picked = await pickStoryPhoto({ service: service('http://dnb.no/a.jpg'), newsId: 'n1', headline: 'h', body: '', sources: [], deps: { desk: desk as never, resolveSources: vi.fn(async () => []) } })
    expect((desk.mock.calls[0][0] as unknown as { verifiedCandidates: unknown[] }).verifiedCandidates).toEqual([])
    expect(picked).toEqual({ photo: null, reason: 'No photo of this story was found.' })
  })

  it('a "Top 5" thumbnail that scores low leaves the page as text, with the reason', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis(STORY_PHOTO_ID, { visualSummary: 'A "Top 5" graphic with text.' })], scores: [score(STORY_PHOTO_ID, 0.3)], gateResults: [], assignments: [] }))
    // (the matcher assigns nothing under its threshold)
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/top5.jpg'), newsId: 'n1', headline: 'DNB beats forecasts', body: '', sources: [], deps: { desk: deskOf(match) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked).toEqual({ photo: null, reason: 'None of the 1 photo found shows this story (the closest: A "Top 5" graphic with text).' })
  })

  it('never an unchecked photo: a check that cannot run leaves the page as text', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'vision_unavailable' as const, analyses: [], scores: [], gateResults: [], assignments: [] }))
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/a.jpg'), newsId: 'n1', headline: 'h', body: '', sources: [], deps: { desk: deskOf(match) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toBeNull()
    expect(await pickStoryPhoto({ service: service(null), headline: 'h', body: '', sources: [], deps: { desk: deskOf(match) as never, resolveSources: vi.fn(async () => []) } })).toEqual({ photo: null, reason: 'The photos could not be checked just now, so this page shows text.' })
  })
})

describe('the photo desk searches further when the story\'s own photos do not show it', () => {
  it('a web photo the desk found and its matcher assigned is used, credited to its outlet', async () => {
    const match = async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis(STORY_PHOTO_ID), analysis('web-1')], scores: [score(STORY_PHOTO_ID, 0.3), score('web-1', 0.8)], gateResults: [], assignments: [{ ...score('web-1', 0.8), candidate: {} }] })
    const desk = deskOf(match, [{ id: 'web-1', imageUrl: 'https://gulfnews.com/mubadala.jpg', sourceUrl: 'https://gulfnews.com/a', outlet: 'gulfnews.com' }])
    const picked = await pickStoryPhoto({ service: service('https://x.com/top5.jpg'), newsId: 'n1', headline: 'Mubadala targets $39 billion', body: '', sources: [{ url: 'https://thenationalnews.com/a', source_name: 'The National' }], deps: { desk: desk as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toMatchObject({ url: 'https://gulfnews.com/mubadala.jpg', sourceName: 'gulfnews.com' })
    // The carousels' subject requirements are built for the page, so the identity gate runs.
    expect((desk.mock.calls[0][0] as unknown as { requirements: Array<{ position: number }> }).requirements.map((r) => r.position)).toEqual([1])
  })
})

describe('review of #1655', () => {
  const match = (id: string) => async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis(id, { editorialPhoto: true })], scores: [score(id, 0.8)], gateResults: [], assignments: [] })
  it('a Commons photo is credited with its author and licence; a web photo with its outlet, never the page title', async () => {
    const commons = { id: 'web-commons-1', imageUrl: 'https://upload.wikimedia.org/a.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg', sourceName: 'Dubai Metro train', outlet: 'Jane Doe / Wikimedia Commons, CC BY-SA 4.0' }
    const picked = await pickStoryPhoto({ service: service(null), headline: 'Dubai Metro', body: '', sources: [], deps: { desk: deskOf(match('web-commons-1'), [commons]) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toMatchObject({ sourceName: 'Jane Doe / Wikimedia Commons, CC BY-SA 4.0' })
    const web = { id: 'web-1', imageUrl: 'https://gulfnews.com/p.jpg', sourceUrl: 'https://gulfnews.com/a', sourceName: 'Mubadala targets $39bn | Gulf News', outlet: 'gulfnews.com' }
    const fromWeb = await pickStoryPhoto({ service: service(null), headline: 'Mubadala', body: '', sources: [], deps: { desk: deskOf(match('web-1'), [web]) as never, resolveSources: vi.fn(async () => []) } })
    expect(fromWeb.photo).toMatchObject({ sourceName: 'gulfnews.com' })
  })
  it('a photo too small for the photo box is never used, however well it matches', async () => {
    const small = { id: 'web-1', imageUrl: 'https://gulfnews.com/thumb.jpg', sourceUrl: 'https://gulfnews.com/a', outlet: 'gulfnews.com' }
    const picked = await pickStoryPhoto({ service: service(null), headline: 'Mubadala', body: '', sources: [], deps: { desk: deskOf(match('web-1'), [small], () => ({ ...big, width: 640, height: 340, coverScale: 3.2 })) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toBeNull()
  })
  it('only the story\'s own photos when there is no time for a search', async () => {
    const desk = deskOf(match(STORY_PHOTO_ID))
    await pickStoryPhoto({ service: service('https://x.com/a.jpg'), newsId: 'n', headline: 'h', body: '', sources: [], searchOutside: false, deps: { desk: desk as never, resolveSources: vi.fn(async () => []) } })
    expect(desk.mock.calls[0][0]).toMatchObject({ outsideSearch: false })
  })
})

describe('ENG-1294 — the pasted post\'s own image is the story\'s photo (Andre, 14 Oct)', () => {
  const post = 'https://x.com/videoclaw/status/2100262282878202360'
  const thumb = 'https://pbs.twimg.com/amplify_video_thumb/2100261381853622275/img/g.jpg'
  const matched = (extra: Record<string, unknown> = {}) => vi.fn(async () => ({ status: 'matched', analyses: [analysis('post', { editorialPhoto: false, ...extra })], scores: [], gateResults: [], assignments: [], model: 'm' }))
  const args = { postUrl: post, headline: 'Videoclaw launches', body: 'An AI video agent.' }

  it('used without the relevance or "is it a photograph" checks (a logo or video frame passes)', async () => {
    const match = matched()
    const postImages = vi.fn(async () => [thumb])
    const signal = AbortSignal.timeout(20_000)
    const sink = { service: {} as never, workspaceId: 'ws', actorUserId: 'u' }
    const photo = await pickPastedPostPhoto({ ...args, signal, sink, deps: { postImages, match: match as never } })
    // The read is recorded on the workspace and stopped with the page's time (review of #1680).
    expect(postImages).toHaveBeenCalledWith(post, { signal, sink })
    expect(photo).toEqual({ url: thumb, sourceUrl: post, shows: 'Photo post.' })
    // Checked as the product's own material, with no outlet name to mistake for a watermark.
    expect((match.mock.calls[0] as unknown[])[1]).toEqual([{ id: 'post', imageUrl: thumb, sourceUrl: post }])
    expect((match.mock.calls[0] as unknown[])[3]).toEqual({ ownMaterial: true })
  })

  it('never when unsafe or watermarked, unchecked, or the post shows no https image', async () => {
    expect(await pickPastedPostPhoto({ ...args, deps: { postImages: async () => [thumb], match: matched({ unsafe: true }) as never } })).toBeNull()
    expect(await pickPastedPostPhoto({ ...args, deps: { postImages: async () => [thumb], match: matched({ watermarked: true }) as never } })).toBeNull()
    expect(await pickPastedPostPhoto({ ...args, deps: { postImages: async () => [thumb], match: vi.fn(async () => ({ status: 'vision_unavailable', analyses: [] })) as never } })).toBeNull()
    expect(await pickPastedPostPhoto({ ...args, deps: { postImages: async () => ['http://insecure/x.jpg'], match: matched() as never } })).toBeNull()
    expect(await pickPastedPostPhoto({ ...args, deps: { postImages: async () => { throw new Error('down') }, match: matched() as never } })).toBeNull()
  })
})

describe('ENG-2402 — a reel never takes a photo found only under a short form of the name', () => {
  // A carousel places such a photo and holds the piece for a person; a reel has no such check.
  const rupa = 'Rupa Biswas Sen'
  const requirement = { position: 1, kind: 'named_person' as const, identityEntities: [rupa], protectedEntities: [rupa], storyEntities: [rupa], requiresExactEvent: false, reasonCodes: [], entityKinds: { 'rupa biswas sen': 'person' as const } }
  const short = { id: 'short', imageUrl: 'https://img.example/short.jpg', sourceUrl: 'https://www.theweek.in/leisure/how-rupa-biswas-went-from-a-salt-lake-loft.html', pageText: 'A song’s 44-year wait: how Rupa Biswas went from a Salt Lake loft to GTA 6' }
  const whole = { id: 'whole', imageUrl: 'https://img.example/whole.jpg', sourceUrl: 'https://www.newsgram.com/interview/rupa-biswas-sen', pageText: 'Conversation with Bengali singer Rupa Biswas Sen' }
  const person = (candidateId: string) => ({ ...analysis(candidateId, { entities: ['Rupa Biswas'], depictsIdentifiablePeople: true }), textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false })
  const named = (candidateId: string, totalScore: number) => ({ ...score(candidateId, totalScore), entityMatch: 1, sameEvent: false, rationale: '' })
  const pick = (candidates: Array<typeof short>, scores: Array<ReturnType<typeof named>>) => deskPick({
    slide: { position: 1, headline: 'Rupa Biswas Sen sang Aaj Shanibar' },
    match: { model: 'm', status: 'matched', analyses: candidates.map((candidate) => person(candidate.id)), scores, gateResults: [], assignments: [] } as never,
    candidates, measured: new Map(candidates.map((candidate) => [candidate.id, { bytes: Buffer.alloc(0), measurement: big }])) as never, requirements: [requirement],
  })

  it('passes over it for the next photo, and takes none when it is the only one', () => {
    expect(pick([short, whole], [named('short', 0.9), named('whole', 0.7)])?.candidateId).toBe('whole')
    expect(pick([short], [named('short', 0.9)])).toBeUndefined()
    expect(pick([whole], [named('whole', 0.7)])?.reasonCodes).not.toContain('person_named_by_short_name')
  })
})

describe('ENG-2444 2c review — a reel refuses a violent photo unless its workspace allows game and film violence', () => {
  const violentMatch = async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis('web-1', { editorialPhoto: true, violence: true })], scores: [score('web-1', 0.8)], gateResults: [], assignments: [] })
  const web = { id: 'web-1', imageUrl: 'https://ign.example/gta.jpg', sourceUrl: 'https://ign.example/a', outlet: 'ign.example' }
  /** A client with the news row and the workspace's agent config. */
  const workspaceService = (agentConfig: unknown) => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.maybeSingle = async () => ({ data: table === 'client_workspaces' ? { agent_config: agentConfig } : null, error: null })
      return chain
    },
  }) as never
  const pick = (agentConfig: unknown, workspaceId: string | null = 'ws-1') => pickStoryPhoto({
    service: workspaceService(agentConfig), headline: 'GTA 6 trailer', body: '', sources: [], workspaceId,
    deps: { desk: deskOf(violentMatch, [web]) as never, resolveSources: vi.fn(async () => []) },
  })
  it('on by default (no workspace, missing value: Andre, 27 Nov), off only when the workspace turns it off', async () => {
    expect((await pick({})).photo).toMatchObject({ url: 'https://ign.example/gta.jpg' })
    expect((await pick({ carouselPhotoViolence: false }, null)).photo).toMatchObject({ url: 'https://ign.example/gta.jpg' })
    expect((await pick({ carouselPhotoViolence: false })).photo).toBeNull()
  })
})

describe('ENG-2437 — the story\'s own photo carries its page\'s words, as a carousel\'s does (ENG-2385)', () => {
  // Production 05ae4797 (carousel): the scraped photo of Rupa Biswas Sen was checked with no page words, so "no page
  // names her" refused it. Neutral addresses here: only the page's words can name her.
  const rupa = 'Rupa Biswas Sen'
  const own = 'https://media.example/2026-11/a1b2c3.jpg'
  const article = { url: 'https://gulfnews.com/entertainment/a-1.500758707', source_name: 'gulfnews.com', title: `${rupa}'s 44-year-old Bengali disco hit finds global fame in GTA 6` }
  const portrait = { ...analysis(STORY_PHOTO_ID, { entities: [rupa], depictsIdentifiablePeople: true, prominentPeople: 1 }), textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false }
  const matched = async () => ({ model: 'm', status: 'matched' as const, analyses: [portrait], scores: [{ ...score(STORY_PHOTO_ID, 0.85), entityMatch: 1, sameEvent: false, rationale: '' }], gateResults: [], assignments: [] })
  const pick = (source: Partial<typeof article>, resolved: Array<Record<string, unknown>> = []) => {
    const desk = deskOf(matched)
    const picked = pickStoryPhoto({
      service: service(own), newsId: 'n1', headline: `${rupa}'s song is in GTA 6`, body: `The Bengali singer ${rupa} recorded Aaj Shanibar in 1982.`,
      sources: [source as typeof article], searchOutside: false, deps: { desk: desk as never, resolveSources: vi.fn(async () => resolved) as never },
    })
    return { picked, desk }
  }
  const storyCandidate = (desk: ReturnType<typeof deskOf>) => (desk.mock.calls[0][0] as unknown as { verifiedCandidates: Array<Record<string, unknown>> }).verifiedCandidates[0]

  it('with the article\'s title, its real photo of her is used, credited to its publisher', async () => {
    const { picked, desk } = pick(article)
    expect((await picked).photo).toEqual({ url: own, sourceUrl: article.url, sourceName: 'gulfnews.com', shows: `Photo ${STORY_PHOTO_ID}.` })
    expect(storyCandidate(desk)).toMatchObject({ id: STORY_PHOTO_ID, imageUrl: own, sourceUrl: article.url, pageText: article.title })
  })

  it('with the words read off its page when that page, read again, still shows this photo', async () => {
    const words = `She once scolded her son for playing GTA. Now ${rupa}'s song features in GTA 6`
    const { picked, desk } = pick(article, [{ imageUrl: own, sourceUrl: article.url, sourceName: 'gulfnews.com', pageText: words }])
    expect((await picked).photo).toMatchObject({ url: own })
    expect(storyCandidate(desk)).toMatchObject({ id: STORY_PHOTO_ID, pageText: words })
  })

  it('review — never another photo\'s words (its alt text describes that photo), and never the headline as its name', async () => {
    const { picked, desk } = pick({ url: article.url, title: article.title }, [{ imageUrl: 'https://gulfnews.com/other.jpg', sourceUrl: article.url, pageText: `${rupa} at the 1982 recording` }])
    await picked
    expect(storyCandidate(desk)).toMatchObject({ pageText: article.title, sourceName: 'gulfnews.com', outlet: 'gulfnews.com' })
  })

  it('without any words naming her it is still refused (what the fix gives it is what lets it through)', async () => {
    const { picked } = pick({ url: article.url, source_name: 'gulfnews.com' })
    expect((await picked).photo).toBeNull()
  })
})

describe('ENG-2437 review — the scraped photo is the first source that has one, not always the first source', () => {
  it('takes the page and words of the source whose photo it is', async () => {
    const own = 'https://cdn.second.example/rupa.jpg'
    const first = { url: 'https://first.example/a', source_name: 'first.example', title: 'A story about a game' }
    const second = { url: 'https://second.example/b', source_name: 'second.example', title: 'Rupa Biswas Sen on her 1982 song' }
    const desk = deskOf(async () => ({ model: 'm', status: 'matched' as const, analyses: [], scores: [], gateResults: [], assignments: [] }))
    await pickStoryPhoto({
      service: service(own), newsId: 'n1', headline: 'h', body: '', sources: [first, second], searchOutside: false,
      deps: { desk: desk as never, resolveSources: vi.fn(async () => [{ imageUrl: own, sourceUrl: second.url, sourceName: 'second.example', pageText: 'Rupa Biswas Sen, singer' }]) as never },
    })
    const [story, ...rest] = (desk.mock.calls[0][0] as unknown as { verifiedCandidates: Array<Record<string, unknown>> }).verifiedCandidates
    expect(story).toMatchObject({ id: STORY_PHOTO_ID, imageUrl: own, sourceUrl: second.url, sourceName: 'second.example', outlet: 'second.example', pageText: 'Rupa Biswas Sen, singer' })
    expect(rest).toEqual([])
  })
})

describe('ENG-2437 review — a story photo with no cited source gets no name', () => {
  it('neither its image host nor anything else, as before', async () => {
    const desk = deskOf(async () => ({ model: 'm', status: 'matched' as const, analyses: [], scores: [], gateResults: [], assignments: [] }))
    await pickStoryPhoto({ service: service('https://static.toiimg.com/photo/123.jpg'), newsId: 'n1', headline: 'h', body: '', sources: [], searchOutside: false, deps: { desk: desk as never, resolveSources: vi.fn(async () => []) } })
    const [story] = (desk.mock.calls[0][0] as unknown as { verifiedCandidates: Array<Record<string, unknown>> }).verifiedCandidates
    expect(story).toMatchObject({ id: STORY_PHOTO_ID, sourceUrl: 'https://static.toiimg.com/photo/123.jpg' })
    expect(story.sourceName).toBeUndefined()
    expect(story.pageText).toBeUndefined()
  })
})

describe('ENG-2478 — the story\'s names classified, as a carousel\'s are', () => {
  it('hands the classifier\'s kinds to the photo checks (a team\'s name is no person\'s)', async () => {
    const classify = vi.fn(async () => ({ status: 'classified' as const, kinds: { 'tua tagovailoa': 'person' as const, falcons: 'organization' as const } }))
    const desk = vi.fn(async () => null)
    await pickStoryPhoto({ service: service(null), headline: 'Falcons Release Tua Tagovailoa', body: 'Atlanta released Tua Tagovailoa.', sources, deps: { desk: desk as never, resolveSources, classify } })
    expect(classify).toHaveBeenCalledWith(expect.objectContaining({ articleTitle: 'Falcons Release Tua Tagovailoa', phrases: expect.arrayContaining(['Tua Tagovailoa']) }))
    expect((desk.mock.calls[0] as unknown as [{ requirements: Array<{ entityKinds?: unknown }> }])[0].requirements[0].entityKinds).toEqual({ 'tua tagovailoa': 'person', falcons: 'organization' })
  })

  it('goes on with the word lists when the classifier is unavailable', async () => {
    const classify = vi.fn(async () => ({ status: 'unavailable' as const, reason: 'no key' }))
    const desk = vi.fn(async () => null)
    const picked = await pickStoryPhoto({ service: service(null), headline: 'Falcons Release Tua Tagovailoa', body: 'Atlanta released Tua Tagovailoa.', sources, deps: { desk: desk as never, resolveSources, classify } })
    expect((desk.mock.calls[0] as unknown as [{ requirements: Array<{ entityKinds?: unknown }> }])[0].requirements[0].entityKinds).toBeUndefined()
    expect(picked.photo).toBeNull()
  })
})

describe('ENG-2478 — a photo placed by its article page\'s name', () => {
  it('says it shows the page\'s person, never the matcher\'s guess', async () => {
    const own = 'https://images.example/tua.jpg'
    const tuaSources = [{ url: 'https://nflspinzone.com/tua', source_name: 'nflspinzone.com', title: 'Landing spots for Tua Tagovailoa' }]
    const resolve = vi.fn(async () => [{ imageUrl: own, sourceUrl: 'https://nflspinzone.com/tua', sourceName: 'nflspinzone.com', pageText: 'Where might Tua Tagovailoa land after his release?' }])
    const match = vi.fn(async () => ({
      model: 'm', status: 'matched' as const,
      analyses: [analysis(STORY_PHOTO_ID, { visualSummary: 'Marcus Mariota smiling on the field.', entities: ['Marcus Mariota'], depictsIdentifiablePeople: true, prominentPeople: 1, editorialPhoto: true })],
      scores: [{ ...score(STORY_PHOTO_ID, 0.58), sameEvent: false, entityMatch: 0, reasonCodes: ['article_page_names_person'] }],
      gateResults: [], assignments: [],
    }))
    const classify = vi.fn(async () => ({ status: 'unavailable' as const, reason: 'test' }))
    const picked = await pickStoryPhoto({ service: service(own), newsId: 'n1', headline: 'Falcons Release Tua Tagovailoa', body: 'Atlanta released Tua Tagovailoa.', sources: tuaSources, deps: { desk: deskOf(match) as never, resolveSources: resolve, classify } })
    expect(picked.photo).toMatchObject({ url: own, shows: 'The article\'s own photo of Tua Tagovailoa.' })
  })
})
