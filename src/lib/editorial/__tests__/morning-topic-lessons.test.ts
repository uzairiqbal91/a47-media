import { beforeEach, describe, expect, it, vi } from 'vitest'

const loadWorkspaceLessons = vi.fn()
vi.mock('@/lib/learning/lessons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/learning/lessons')>()),
  loadWorkspaceLessons: (...args: unknown[]) => loadWorkspaceLessons(...args),
}))

import { MORNING_TOPIC_LESSONS_MAX, readTopicLessons } from '../morning-pack-loader'

/** ENG-1824 — the morning reads only the lessons about WHICH stories to make. */
describe('readTopicLessons (ENG-1824)', () => {
  const lesson = (id: string, text: string, targets: string[]) => ({ id, text, targets, bans: [] })
  beforeEach(() => { loadWorkspaceLessons.mockReset() })

  it('keeps the topic lessons, in the read\'s order, and drops the rest', async () => {
    loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [
      lesson('a', 'Every story needs a clear Malaysia angle.', ['topic', 'copy', 'caption']),
      lesson('b', 'Keep all text inside the template shapes.', ['visual']),
      lesson('c', 'Pick a vendor claim not covered this week.', ['topic']),
    ] })
    await expect(readTopicLessons({} as never, 'ws-1')).resolves.toEqual([
      'Every story needs a clear Malaysia angle.',
      'Pick a vendor claim not covered this week.',
    ])
    expect(loadWorkspaceLessons).toHaveBeenCalledWith({}, 'ws-1')
  })

  it(`sends at most ${MORNING_TOPIC_LESSONS_MAX}`, async () => {
    loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: Array.from({ length: 12 }, (_, i) => lesson(`l${i}`, `Rule ${i}`, ['topic'])) })
    await expect(readTopicLessons({} as never, 'ws-1')).resolves.toHaveLength(MORNING_TOPIC_LESSONS_MAX)
  })

  it('a failed read plans without them, never a failed morning', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    loadWorkspaceLessons.mockResolvedValue({ ok: false, error: 'boom' })
    await expect(readTopicLessons({} as never, 'ws-1')).resolves.toEqual([])
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})
