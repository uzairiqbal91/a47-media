/**
 * ENG-1218 — "from this video only, no web search" + a pasted link: research reads only that link.
 *
 * Staging, 10 Oct, Torchlight 10: the agent pinned the operator's video in `source_urls`, and the
 * engine's corroboration search still filled the empty source slots (cryptobriefing.com was cited).
 * The producers' tests (`content-research-identity.test.ts`, `research-topic-guards.test.ts`) prove the
 * rule reaches the engine; this file covers the reading of the operator's words and the engine wiring.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const requestWordsMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/content/operator-brief', async (orig) => ({
  ...(await orig<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorRequestWords: requestWordsMock,
}))

import { readPastedSourcesOnly } from '@/lib/agent/pasted-sources-only'
import { outsideSearchRuledOut, outsideSearchRuledOutFor } from '@/lib/content/own-copy'

const VIDEO = 'https://x.com/a16z/status/2108287764303372392'
const PRODUCTION_MESSAGE = `Write a short LinkedIn text post (no images) from this video only, no web search: ${VIDEO}`

const operatorWords = (over: Record<string, unknown> = {}) => ({
  brief: null, context: null, plannedHeadline: null, message: '', requestMessages: [] as string[], earlierMessages: [],
  requestAnswers: [] as string[], conversationAnswers: [], readFailed: false, ...over,
})
const client = {} as SupabaseClient

describe('ENG-1218 — the operator ruling out a search beyond their link', () => {
  it.each([
    PRODUCTION_MESSAGE,
    `Write a LinkedIn post from this video only: ${VIDEO}`,
    `LinkedIn post about this, no web search please ${VIDEO}`,
    `Turn this into a post. Use only this link. ${VIDEO}`,
    `Make a carousel only from this article ${VIDEO}`,
    `Write it from just these posts, nothing else ${VIDEO}`,
    `Summarise this report. No other sources. ${VIDEO}`,
    `Do not search the web, just use this video ${VIDEO}`,
    `This video is the only source. ${VIDEO}`,
    `Build it from the pasted link only`,
    // Review round 2 — a plain-words ask inside the same message stays inside their own material.
    `No web search. Lead with this video and use the other articles I pasted for context: ${VIDEO} https://example.com/a`,
    'Only these two links, no web search. Use the other articles as background.',
    'From this video only, no web search. Back it up with quotes from the clip',
    "No web search, from this video only. You can research the speaker's name in the video itself",
    'No web search. Use this video only, and include more sources from my notes below',
    "from this video only, no web search. Corroborate the numbers against the video's own captions",
  ])('reads %j as ruling search out', (message) => {
    expect(outsideSearchRuledOut(message)).toBe(true)
  })

  it.each([
    `Write a short LinkedIn text post from this video: ${VIDEO}`,
    `Make a post on this, and only this post is urgent ${VIDEO}`,
    `Not only from this video — find other coverage too ${VIDEO}`,
    `No web search needed? Actually please search the web for more on this ${VIDEO}`,
    `There's no research on this yet ${VIDEO}`,
    'Make only the video, not a carousel',
    // Review round 1 — rules about the pictures, "research" as a noun, a clip given a role, and a lift
    // in the same message.
    `Do not search the web for images. Write a post from this video ${VIDEO}`,
    `no web search for photos, a post on this ${VIDEO}`,
    `No research paper jargon please ${VIDEO}`,
    `Use this clip only for the hook, and back it up with other coverage ${VIDEO}`,
    `Make a reel with this video only as the hero ${VIDEO}`,
    `From these posts only, but also add context from the web ${VIDEO}`,
  ])('does not read %j as ruling search out', (message) => {
    expect(outsideSearchRuledOut(message)).toBe(false)
  })

  it('reads the request newest first: the rule holds at a later answer, and a newer research ask lifts it', () => {
    expect(outsideSearchRuledOutFor(['LinkedIn, please', PRODUCTION_MESSAGE])).toBe(true)
    expect(outsideSearchRuledOutFor(['Can you search the web for more context too?', PRODUCTION_MESSAGE])).toBe(false)
    expect(outsideSearchRuledOutFor(['LinkedIn, please'])).toBe(false)
    // Review round 1 — a lift in any wording, not only a polite request.
    for (const lift of ['Actually, look for other sources too', 'Fine, you can search the web', 'go wider and add more sources']) {
      expect(outsideSearchRuledOutFor([lift, PRODUCTION_MESSAGE]), lift).toBe(false)
    }
    // …and never a negated one, nor sources they handed over themselves.
    expect(outsideSearchRuledOutFor(["Don't add other sources", PRODUCTION_MESSAGE])).toBe(true)
    expect(outsideSearchRuledOutFor(['Use the other articles I pasted too', PRODUCTION_MESSAGE])).toBe(true)
    expect(outsideSearchRuledOut(`Use this video and no other sources ${VIDEO}`)).toBe(true)
  })
})

describe('ENG-1218 — readPastedSourcesOnly, from the operator\'s words for this request', () => {
  beforeEach(() => {
    requestWordsMock.mockReset()
  })

  it('the production message with its pasted video: only the video', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({ message: PRODUCTION_MESSAGE }))
    await expect(readPastedSourcesOnly(client, { sourceUrls: [VIDEO], taskId: 't1', workspaceId: 'w1', conversationId: 'c1' }))
      .resolves.toEqual({ pastedOnly: true, readFailed: false })
    expect(requestWordsMock).toHaveBeenCalledWith(client, { taskId: 't1', workspaceId: 'w1', conversationId: 'c1' })
  })

  it('carries across the request: "no web search" last turn, "go ahead" now', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({ message: 'go ahead', requestMessages: [PRODUCTION_MESSAGE] }))
    await expect(readPastedSourcesOnly(client, { sourceUrls: [VIDEO], taskId: 't1' })).resolves.toEqual({ pastedOnly: true, readFailed: false })
  })

  it('reads nothing for a plain topic request — no pinned link, no link in their message', async () => {
    await expect(readPastedSourcesOnly(client, { sourceUrls: [], operatorLinks: [], taskId: 't1' })).resolves.toEqual({ pastedOnly: false, readFailed: false })
    expect(requestWordsMock).not.toHaveBeenCalled()
  })

  it('review round 1 — a topic-only call in a turn whose message carries the link is still checked', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({ message: PRODUCTION_MESSAGE }))
    await expect(readPastedSourcesOnly(client, { sourceUrls: [], operatorLinks: [VIDEO], taskId: 't1' }))
      .resolves.toEqual({ pastedOnly: true, readFailed: false })
  })

  it('this turn\'s message leads: its lift is not shadowed by an older answer', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({
      message: 'Fine, you can search the web',
      requestAnswers: ['From this video only'],
      requestMessages: [PRODUCTION_MESSAGE],
    }))
    await expect(readPastedSourcesOnly(client, { sourceUrls: [VIDEO], taskId: 't1' })).resolves.toEqual({ pastedOnly: false, readFailed: false })
  })

  it('a failed read is reported for a retry, never read as "they did not say"', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({ readFailed: true }))
    await expect(readPastedSourcesOnly(client, { sourceUrls: [VIDEO], taskId: 't1' })).resolves.toEqual({ pastedOnly: false, readFailed: true })
  })

  it('"no web search" inside quoted copy they pasted is not their rule', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({ message: `Post this caption with the video: "From this video only, no web search." ${VIDEO}` }))
    await expect(readPastedSourcesOnly(client, { sourceUrls: [VIDEO], taskId: 't1' })).resolves.toEqual({ pastedOnly: false, readFailed: false })
  })
})

describe('ENG-1218 — the engine runs no search, and reuses nothing, when only the pasted links count', () => {
  const SRC = readFileSync(resolve(process.cwd(), 'src/lib/ai/research-topic.ts'), 'utf8')
  const body = SRC.slice(SRC.indexOf('export async function researchTopicToArticle('))

  it('the pasted links fill the whole cited set: no search slot is left', () => {
    expect(body).toContain('const searchSlots = pastedSourcesOnly && hasPinned ? 0 : Math.max(0, MAX_CITED_SOURCES - pinned.length)')
  })

  it('every search in the engine runs inside the searched-slots branch', () => {
    const branch = body.indexOf('if (searchSlots > 0) {')
    expect(branch).toBeGreaterThan(-1)
    const calls = [...body.matchAll(/findVerifiedResearchSources\(/g)].map((match) => match.index ?? 0)
    expect(calls.length).toBeGreaterThan(0)
    for (const at of calls) expect(at).toBeGreaterThan(branch)
  })

  it('an earlier article for the same link is never reused (it may carry searched sources)', () => {
    expect(body).toMatch(/const reuse = [^\n]*\|\| pastedSourcesOnly \? null : await findReusableResearch\(/)
  })

  it('review round 1 — a pasted-only article is never offered for reuse later (no embedding)', () => {
    expect(body).toMatch(/const topicEmbedding = [^\n]*\|\| pastedSourcesOnly \? null : await embedResearchTopic\(topic\)/)
  })
})
