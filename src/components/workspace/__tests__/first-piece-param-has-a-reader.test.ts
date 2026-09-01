import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  FIRST_PIECE_PARAM,
  FIRST_PIECE_VALUE,
  firstPieceHref,
  firstPieceTopicHref,
  isFirstPieceRequest,
  readFirstPieceTopic,
} from '../first-piece-param'

/**
 * ENG-477 — **the test this whole ticket exists because nobody wrote.**
 *
 * `OnboardingReceipt` shipped a "Write my first piece" button pointing at
 * `/w/{id}?prompt=first-piece`. Nothing read it. The string occurred exactly once in `src/` — at
 * the link emitting it — so the button had never done anything, for anyone, since the day it
 * shipped. The exit was drawn; the destination was never built.
 *
 * Naming the constant does not fix that. A named constant with no consumer is the same dead link
 * with better spelling. So the first case below asserts the WIRING: that a real reader exists, in a
 * file other than the one that emits the link, and that it is mounted into the chat panel.
 *
 * If someone deletes the hook or unmounts it, this goes red — which is the failure the original
 * bug never produced.
 */

const SRC = join(process.cwd(), 'src')

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8')
}

describe('the first-piece param has a reader, and the reader is mounted', () => {
  it('has a consumer that is not the emitter', () => {
    const hook = read('components/workspace/useFirstPiece.ts')

    expect(hook).toContain('isFirstPieceRequest')
    expect(hook).toContain('FIRST_PIECE_PARAM')
  })

  it('is actually mounted in the chat panel — a hook nobody calls is the same dead link', () => {
    const panel = read('components/workspace/ChatPanel.tsx')

    expect(panel).toContain('useFirstPiece')
    // Imported AND invoked. An import alone would satisfy a grep and do nothing at runtime.
    expect(panel).toMatch(/useFirstPiece\(\{/)
  })

  it('the emitter builds its href from the shared module, not by hand', () => {
    const receipt = read('components/mission-control/OnboardingReceipt.tsx')

    expect(receipt).toContain('firstPieceHref')
    // The hand-built href is what broke — two halves free to drift silently. Matching the
    // TEMPLATE rather than the bare string on purpose: the docblock above the button quotes the
    // old literal to explain the bug, and a test that cannot tell prose from code would fail on
    // the explanation instead of the defect.
    expect(receipt).not.toMatch(/href=\{`\/w\/\$\{/)
  })

  it('the composed instruction the reader sends exists and is reachable from it', () => {
    const hook = read('components/workspace/useFirstPiece.ts')

    expect(hook).toContain('composeFirstArticleInstruction')
  })

  /**
   * ENG-477, seventh run-through — onboarding's LAST screen is the emitter now.
   *
   * Andre: *"as soon as the user clicks 'go live', it should link out directly to the client's
   * workspace chat. The prompt for the first content already input on the chat and the research is
   * happening. This way the client can see in action where and how the content is actually
   * created."*
   *
   * Screen 7 used to run the turn itself — open a chat stream from the onboarding page, read it to
   * completion, poll for the article and render it there. Every one of those pieces was a
   * reconstruction of work happening in a product the client had never seen. The assertions below
   * are that the hand-off exists AND that the reconstruction is gone, because leaving both would
   * mean two paths writing the same first article.
   */
  it('screen 7 hands off through the shared href rather than a hand-built one', () => {
    const screen = read('components/mission-control/OnboardingFirstArticle.tsx')

    expect(screen).toContain('firstPieceTopicHref')
    expect(screen).not.toMatch(/router\.push\(`\/w\/\$\{/)
  })

  it('screen 7 no longer runs the turn itself', () => {
    const screen = read('components/mission-control/OnboardingFirstArticle.tsx')

    // The chat transport, the article poll and the stage labels all belonged to the old in-page
    // run. A second path that writes the first article is a second place for it to go wrong, and
    // the client would be watching the wrong one.
    expect(screen).not.toContain('/api/agent/')
    expect(screen).not.toContain('first-article')
    expect(screen).not.toContain('advanceStage')
  })

  it('screen 7 still takes the workspace live BEFORE handing off', () => {
    // The O6 gate refuses to drive a workspace that has not gone live, so arriving in the chat of a
    // locked workspace produces a refusal instead of an article.
    const screen = read('components/mission-control/OnboardingFirstArticle.tsx')

    expect(screen).toContain('go-live-and-write')
  })
})

describe('the param helpers fail closed', () => {
  it('builds an href the reader recognises — round trip, not two hand-written strings', () => {
    const href = firstPieceHref('ws-1')
    const value = new URL(href, 'https://example.com').searchParams.get(FIRST_PIECE_PARAM)

    expect(isFirstPieceRequest(value ?? undefined)).toBe(true)
  })

  it('round-trips a topic through the href', () => {
    const href = firstPieceTopicHref('ws-1', 'Fintech licensing under the new CMA rules')
    const params = new URL(href, 'https://example.com').searchParams

    expect(isFirstPieceRequest(params.get(FIRST_PIECE_PARAM) ?? undefined)).toBe(true)
    expect(readFirstPieceTopic(params.get('topic') ?? undefined)).toBe(
      'Fintech licensing under the new CMA rules',
    )
  })

  it('encodes a topic containing characters that would otherwise break the query string', () => {
    const href = firstPieceTopicHref('ws-1', 'Banking & fintech: what changed?')
    const params = new URL(href, 'https://example.com').searchParams

    expect(readFirstPieceTopic(params.get('topic') ?? undefined)).toBe(
      'Banking & fintech: what changed?',
    )
  })

  it('refuses a repeated param rather than picking one arbitrarily', () => {
    expect(isFirstPieceRequest([FIRST_PIECE_VALUE, 'something-else'])).toBe(false)
    expect(readFirstPieceTopic(['a', 'b'])).toBeNull()
  })

  it('refuses a missing or wrong value', () => {
    expect(isFirstPieceRequest(undefined)).toBe(false)
    expect(isFirstPieceRequest('')).toBe(false)
    expect(isFirstPieceRequest('first_piece')).toBe(false)
  })

  it('treats a whitespace-only topic as no topic', () => {
    expect(readFirstPieceTopic('   ')).toBeNull()
  })
})
