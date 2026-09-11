/**
 * ENG-606 (ENG-594 U10) — today's card minus what the client put aside.
 *
 * The view subtracts; the plan row keeps everything. `daily_plans.context` is the record of what
 * the morning saw, and a decision made at 09:40 is not part of what the run believed at 08:30.
 */
import { describe, expect, it } from 'vitest'

import { withoutDismissedStories } from '../today-view'

const plan = (stories: unknown[], count = stories.length) =>
  ({
    id: 'plan-1',
    context: {
      weekday: 'Friday',
      unreported_social: stories,
      unverified_social_count: count,
    },
  }) as never

const story = (url: string, title = 'A story') => ({
  title,
  accounts: ['@deadline'],
  firstBy: '@deadline',
  topEngagement: 10,
  postUrl: url,
  firstPostedAt: null,
})

describe('withoutDismissedStories', () => {
  it('removes the dismissed story and leaves the rest', () => {
    const out = withoutDismissedStories(
      plan([story('https://a.example/1'), story('https://a.example/2')]),
      [{ postUrl: 'https://a.example/1', title: 'A story' }],
    )
    const ctx = out.context as Record<string, unknown>
    expect(ctx.unreported_social).toHaveLength(1)
    expect((ctx.unreported_social as { postUrl: string }[])[0].postUrl).toBe('https://a.example/2')
  })

  it('⚠ rewrites the COUNT alongside the list it counts', () => {
    /**
     * The recurring shape this codebase keeps finding: the number you show must come from the thing
     * that decides it. A header reading 5 above a list of 4 is that bug, and the quiet-day sentence
     * reads the same number.
     */
    const out = withoutDismissedStories(
      plan([story('https://a.example/1'), story('https://a.example/2')]),
      [{ postUrl: 'https://a.example/1', title: 'A story' }],
    )
    const ctx = out.context as Record<string, unknown>
    expect(ctx.unverified_social_count).toBe(1)
    expect(ctx.unverified_social_count).toBe((ctx.unreported_social as unknown[]).length)
  })

  it('⚠ never writes back — the plan it was given keeps every story', () => {
    const original = plan([story('https://a.example/1'), story('https://a.example/2')])
    withoutDismissedStories(original, [{ postUrl: 'https://a.example/1', title: 'A story' }])

    const ctx = (original as unknown as { context: Record<string, unknown> }).context
    expect(ctx.unreported_social).toHaveLength(2)
    expect(ctx.unverified_social_count).toBe(2)
  })

  it('returns the plan untouched when nothing matches, and keeps its other keys', () => {
    const original = plan([story('https://a.example/1')])
    const out = withoutDismissedStories(original, [{ postUrl: 'https://b.example/9', title: 'Other' }])

    expect(out).toBe(original)
    expect((out.context as Record<string, unknown>).weekday).toBe('Friday')
  })

  it('survives a plan with no stories, no context, and a context that is not an object', () => {
    expect(withoutDismissedStories(plan([]), [{ postUrl: 'x', title: 'y' }])).toBeTruthy()
    expect(
      withoutDismissedStories({ id: 'p', context: null } as never, [{ postUrl: 'x', title: 'y' }]),
    ).toBeTruthy()
    expect(
      withoutDismissedStories({ id: 'p', context: [1, 2] } as never, [{ postUrl: 'x', title: 'y' }]),
    ).toBeTruthy()
  })
})
