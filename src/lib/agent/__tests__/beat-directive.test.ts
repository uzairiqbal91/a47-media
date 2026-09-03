/**
 * ENG-482 follow-up — the beat directive, and the social-first routing carve-out.
 *
 * Two production observations, one request shape:
 *   • a `technology, business` masthead asked "give me the top trending news today" and the SCAN
 *     returned Nepal floods and Iranian strikes;
 *   • a Southeast-Asian-infrastructure masthead asked the same and RESEARCH returned
 *     "NYC AI education ban".
 * Both paths invented a global subject because none was named. This block is the shared fix.
 */
import { describe, expect, it } from 'vitest'

import { __beatDirectiveForTests as beatDirective } from '../workspace-context'

const BEAT = 'technology, business — for engineers and operators'

describe('the beat directive', () => {
  it('states the beat and what to do when no subject is named', () => {
    const text = beatDirective(BEAT, false)

    expect(text).toContain(BEAT)
    expect(text).toMatch(/what this desk covers/i)
    expect(text).toMatch(/that beat IS the subject/i)
  })

  /**
   * The operator's own request must still win. This codebase already settles that a chat request
   * supersedes brand defaults, and a directive that quietly redirected an explicit ask would be a
   * worse bug than the one it fixes.
   */
  it('never lets the beat override a subject the operator named', () => {
    const text = beatDirective(BEAT, false)

    expect(text).toMatch(/cover what they asked for, even if it/i)
    expect(text).toMatch(/never substitute the beat for their/i)
  })

  it('says nothing at all when the workspace has not declared a beat', () => {
    expect(beatDirective(null, true)).toBe('')
    expect(beatDirective(null, false)).toBe('')
  })

  /**
   * The routing half is SELF-CANCELLING, like the `ask_operator` rule it sits beside: a workspace
   * without the scanner keeps today's behaviour byte-for-byte, so this can never route a desk toward
   * a tool it does not have.
   */
  it('adds the social-first rule only where scan_trending is actually enabled', () => {
    const withScanner = beatDirective(BEAT, true)
    const without = beatDirective(BEAT, false)

    expect(withScanner).toMatch(/call scan_trending/i)
    expect(withScanner).toMatch(/x, then reddit/i)
    expect(without).not.toMatch(/scan_trending/i)
    // The beat half survives in both — it fixes the research path too.
    expect(without).toContain(BEAT)
  })

  /**
   * `search_articles` says "FOR A TIMELY / CURRENT-NEWS REQUEST, CALL THIS FIRST" and that rule is
   * right for a request that names a story. The carve-out has to be ADDITIVE and narrow: a
   * permissive rewording of the older rule would loosen it for everything it currently governs.
   */
  it('carves out trending questions without loosening ordinary research', () => {
    const text = beatDirective(BEAT, true)

    expect(text).toMatch(/do\s*\n?not reach for search_articles or research_topic to answer it/i)
    expect(text).toMatch(/naming a specific story is[\s\S]*still ordinary research/i)
  })

  it('keeps research behind the operator picking a lead', () => {
    expect(beatDirective(BEAT, true)).toMatch(/research runs only once the operator picks/i)
  })
})
