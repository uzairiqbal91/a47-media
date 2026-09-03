/**
 * ENG-482 follow-up — LIVE proof that the beat changes the answer.
 *
 * The reported failure: a workspace whose lens declares `technology, business` asked for "the top
 * trending news today" and was handed US-Iran strikes, Nepal floods and German grid sabotage. This
 * runs the same generic ask under two different beats and checks the two lists are not the same
 * world news twice. Skipped unless RUN_LIVE_SCAN=1.
 */
import { describe, expect, it } from 'vitest'

import { scanTrending } from '../scan-trending'

const live = process.env.RUN_LIVE_SCAN === '1' ? describe : describe.skip

live('the beat steers a generic scan', () => {
  it('gives a tech/business desk different leads from a celebrity desk', async () => {
    const tech = await scanTrending({
      platform: 'x',
      beat: 'technology, business — for engineers and operators',
    })
    const gossip = await scanTrending({
      platform: 'x',
      beat: 'celebrity gossip and entertainment — for entertainment readers',
    })

    console.log('TECH   ->', tech.status, '|', tech.topics.map((t) => t.topic).join(' // '))
    console.log('GOSSIP ->', gossip.status, '|', gossip.topics.map((t) => t.topic).join(' // '))

    expect(tech.subject_source).toBe('workspace_beat')
    expect(gossip.subject_source).toBe('workspace_beat')

    // The point of the change: two different mastheads must not receive one generic world-news list.
    const techTopics = tech.topics.map((t) => t.topic.toLowerCase())
    const gossipTopics = gossip.topics.map((t) => t.topic.toLowerCase())
    const overlap = techTopics.filter((t) => gossipTopics.includes(t))

    expect(overlap).toEqual([])
  }, 300_000)

  it('still obeys an explicit off-beat request, and flags it', async () => {
    const result = await scanTrending({
      platform: 'x',
      subject: 'celebrity news and entertainment',
      beat: 'personal finance and markets — for retail investors',
    })

    console.log(
      'OFF-BEAT ->', result.status,
      '| off_beat =', result.off_beat,
      '|', result.topics.map((t) => t.topic).join(' // '),
    )

    expect(result.subject_source).toBe('operator')
    expect(result.subject_scanned).toBe('celebrity news and entertainment')
    // Obeyed, not refused — and the finance masthead is told this is outside its patch.
    if (result.status === 'found') expect(result.off_beat).toBe(true)
  }, 300_000)
})
