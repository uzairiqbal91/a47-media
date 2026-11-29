// @vitest-environment node
/**
 * ENG-1182 — the chat's make_reel: offered only where switched on; charged once (keyed to the tool
 * call, so a replay finds its reel and is never charged twice); records the request and hands it to
 * the background; refunds a reel it could not record; refuses a link that is not a reel source.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  charge: vi.fn(),
  refund: vi.fn(async (..._a: unknown[]) => true),
  existing: null as Record<string, unknown> | null,
  inserted: [] as Array<Record<string, unknown>>,
  insertError: null as { message: string } | null,
  pasted: false,
}))
const alert = vi.hoisted(() => vi.fn(async () => ({ outcome: 'created' })))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: alert }))
vi.mock('@/lib/usage/workspace-billing', () => ({
  chargeAgentTool: m.charge,
  refundWorkspaceCharge: m.refund,
}))

import { affirmsEarlierVideo, chatReelStep, choseEarlierVideo, cleanCopyNoteOf, declinesEarlierVideo, executeMakeReel, executeReelStatus } from '@/lib/agent/make-reel-tool'

function service() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'order', 'limit', 'ilike']) chain[name] = self
      chain.maybeSingle = async () => ({ data: m.existing, error: null })
      chain.insert = (row: Record<string, unknown>) => {
        m.inserted.push(row)
        return { select: () => ({ single: async () => (m.insertError ? { data: null, error: m.insertError } : { data: { ...row }, error: null }) }) }
      }
      chain.update = () => ({ eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) }) })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: m.pasted ? [{ content: 'here' }] : [], error: null })
      return chain
    },
  } as never
}

const SCOPE = { workspaceId: 'ws-1', actorUserId: 'user-1' }
const KEY = 'a47-effect-sha256:abc'
const CHARGE = { status: 'ok', paidBy: 'client', a47Reason: null, chargedTo: 'pub-1', cents: 55, alreadyCharged: false, usageRef: 'dd:1' }

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CHAT_REELS_ENABLED = 'true'
  m.existing = null
  m.inserted = []
  m.insertError = null
  m.pasted = false
  m.charge.mockResolvedValue({ ok: true, charge: CHARGE })
})
afterEach(() => { delete process.env.CHAT_REELS_ENABLED })

describe('make_reel', () => {
  it('charges once, records the request as a chat reel in this conversation, and hands it to the find step', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeReel({ story: 'Rain floods a Dubai Mall car park', style: 'breaking news' }, SCOPE, service(), KEY, 'conv-1', 'task-1', { dispatch })
    expect(result.success).toBe(true)
    const reelId = (result.data as { reelId: string }).reelId
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ workspaceId: 'ws-1', kind: 'reel', cents: 55, dedupeId: reelId }))
    expect(m.inserted[0]).toMatchObject({
      id: reelId, origin: 'chat', requested_by: 'user-1', conversation_id: 'conv-1', chat_stage: 'finding',
      chat_request: { story: 'Rain floods a Dubai Mall car park', postUrl: null, style: 'breaking news' },
      chat_charge: CHARGE,
    })
    expect(dispatch).toHaveBeenCalledWith(reelId, 'find')
    expect((result.data as { note: string }).note).toMatch(/only a person can approve a video/)
  })

  it('a replayed call finds its own reel and is never charged again', async () => {
    m.existing = { id: 'r', status: 'making' }
    const result = await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, 'conv-1')
    expect(result).toMatchObject({ success: true, data: { status: 'making' } })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a reel that could not be recorded is refunded', async () => {
    m.insertError = { message: 'db down' }
    const result = await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn() as never })
    // No row exists to mark, so the charge is given straight back (review: it used to be lost).
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/charge was given back/) })
    expect(m.refund).toHaveBeenCalledWith(expect.anything(), CHARGE, expect.stringMatching(/not recorded/))
    // A refund whose outcome is unknown is never retried: the team is told.
    m.refund.mockResolvedValueOnce(false)
    expect((await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn() as never })).error).toMatch(/team has been told/)
    expect(alert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'refund_failure' }))
    // A charge an earlier crashed attempt made is never refunded blindly.
    vi.clearAllMocks()
    m.charge.mockResolvedValueOnce({ ok: true, charge: { ...CHARGE, alreadyCharged: true } })
    await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn() as never })
    expect(m.refund).not.toHaveBeenCalled()
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it('switched off: refused, nothing charged; a link that is not a reel source, or no ask at all: refused', async () => {
    delete process.env.CHAT_REELS_ENABLED
    expect((await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null)).success).toBe(false)
    process.env.CHAT_REELS_ENABLED = 'true'
    m.pasted = true
    expect((await executeMakeReel({ post_url: 'https://www.youtube.com/watch?v=abc' }, SCOPE, service(), KEY, 'conv-1')).error).toMatch(/not an Instagram, TikTok or X video/)
    m.pasted = false
    expect((await executeMakeReel({}, SCOPE, service(), KEY, null)).error).toMatch(/Say what the reel is about/)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('out of usage: the charge refusal is the answer, and nothing is recorded', async () => {
    m.charge.mockResolvedValueOnce({ ok: false, reason: 'out_of_usage', error: 'This client is out of usage this week.' })
    expect(await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null)).toEqual({ success: false, error: 'This client is out of usage this week.' })
    expect(m.inserted).toHaveLength(0)
  })
})

describe('a link the operator did not paste (staging, 9 Oct: the model supplied one)', () => {
  it('is ignored and the story is searched; a pasted one is used', async () => {
    await executeMakeReel({ story: 'Miracle Garden', post_url: 'https://www.instagram.com/reel/DQOS_ZQEa1h/' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: null, story: 'Miracle Garden' }, source_post_url: '' })
    m.inserted = []
    m.pasted = true
    await executeMakeReel({ story: 'Miracle Garden', post_url: 'https://www.instagram.com/reel/DQOS_ZQEa1h/' }, SCOPE, service(), 'other-key', 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: 'https://www.instagram.com/reel/DQOS_ZQEa1h/' }, platform: 'instagram' })
  })

  it('a pasted link with an underscore in it is still the operator\'s (staging, 9 Oct)', async () => {
    const patterns: string[] = []
    const svc = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        for (const name of ['select', 'eq', 'limit']) chain[name] = () => chain
        chain.ilike = (_c: string, pattern: string) => { patterns.push(pattern); return chain }
        chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: table === 'agent_messages' ? [{ content: 'x' }] : [], error: null })
        return chain
      },
    } as never
    const { operatorPasted } = await import('@/lib/agent/make-reel-tool')
    expect(await operatorPasted(svc, 'conv-1', 'https://x.com/L_ThinkTank/status/1806592432856871312')).toBe(true)
    expect(patterns[0]).toBe('%/l_thinktank/status/1806592432856871312%')
  })

  it('a made-up placeholder link with a story is ignored and the story is searched (production, 10 Oct)', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeReel({ story: 'Wizz Air cancels winter flights to the UAE', post_url: 'https://x.com/none/status/0', style: 'breaking-news' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: null, story: 'Wizz Air cancels winter flights to the UAE' }, source_post_url: '' })
    expect(m.charge).toHaveBeenCalledTimes(1)
  })

  it('a made-up link that is not a reel source, with a story, is ignored too', async () => {
    const result = await executeMakeReel({ story: 'Global Village opens', post_url: 'https://www.youtube.com/watch?v=made-up' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: null } })
  })

  it('only a link with no story and not pasted: asks for one the operator pasted', async () => {
    expect((await executeMakeReel({ post_url: 'https://www.instagram.com/reel/abc/' }, SCOPE, service(), KEY, 'conv-1')).error).toMatch(/operator pasted/)
  })
})

describe('ENG-1183 — a roundup', () => {
  it('2 to 4 stories are one roundup request (charged once); more than 4 is refused before any charge', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    await executeMakeReel({ stories: ['Garden reopens', 'Metro line opens', 'Rain alert'] }, SCOPE, service(), KEY, 'conv-1', null, { dispatch })
    expect(m.charge).toHaveBeenCalledTimes(1)
    // ENG-1195 — 55¢ per story (Andre, 9 Oct): 3 stories, $1.65, in one charge.
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 165 }))
    expect(m.inserted[0]).toMatchObject({ chat_request: { stories: ['Garden reopens', 'Metro line opens', 'Rain alert'], postUrl: null } })
    vi.clearAllMocks()
    expect((await executeMakeReel({ stories: ['a', 'b', 'c', 'd', 'e'] }, SCOPE, service(), 'k2', 'conv-1')).error).toMatch(/at most 4 stories/)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a single entry in stories is one story; stories with a link is refused before any charge', async () => {
    await executeMakeReel({ stories: ['Garden reopens'] }, SCOPE, service(), KEY, 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ chat_request: { story: 'Garden reopens' } })
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 55 }))
    expect((m.inserted[0].chat_request as Record<string, unknown>).stories).toBeUndefined()
    vi.clearAllMocks()
    m.pasted = true
    expect((await executeMakeReel({ stories: ['a', 'b'], post_url: 'https://www.instagram.com/reel/abc/' }, SCOPE, service(), 'k3', 'conv-1')).success).toBe(false)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a link the model added to a roundup (not pasted) is ignored and the roundup made (staging, 9 Oct)', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeReel({ stories: ['Miracle Garden reopens', 'Global Village opens'], post_url: 'https://www.youtube.com/watch?v=made-up' }, SCOPE, service(), 'k4', 'conv-1', null, { dispatch })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ chat_request: { stories: ['Miracle Garden reopens', 'Global Village opens'], postUrl: null } })
  })
})

describe('reel_status', () => {
  it('the step in plain words', () => {
    expect(chatReelStep({ status: 'queued', chat_stage: 'finding' })).toBe('finding a clip')
    expect(chatReelStep({ status: 'making', chat_stage: 'making' })).toBe('making the video')
    expect(chatReelStep({ status: 'ready', chat_stage: 'making' })).toBe('ready')
    expect(chatReelStep({ status: 'failed', chat_stage: 'finding' })).toBe('failed')
  })

  it('no reel asked for yet', async () => {
    const result = await executeReelStatus({ workspaceId: 'ws-1' }, service(), 'conv-1')
    expect(result).toMatchObject({ success: true, data: { reels: [], note: expect.stringMatching(/No reel/) } })
  })
  it('ENG-1617 — where a clean copy came from, for the assistant to say in one line', () => {
    expect(cleanCopyNoteOf({ clean_copy: { note: 'Using a clean copy from X (@creator).' } })).toBe('Using a clean copy from X (@creator).')
    expect(cleanCopyNoteOf({ clean_plan: { kind: 'blur' } })).toBeNull()
    expect(cleanCopyNoteOf(null)).toBeNull()
  })
})

/**
 * ENG-1236 — production, 11 Oct (andre-trungphan (test)): "Make a reel from this video: <Instagram link>"
 * reached make_reel with no link, so the reel searched other clips; the next request, about another
 * story, carried that old link instead. The link now comes from the operator's own message.
 */
describe('ENG-1236 — the video comes from the operator\'s own message', () => {
  const IG = 'https://www.instagram.com/p/DeO-NjwTV7n/'
  const turn = { message: '', createdAt: '2026-10-11T08:00:00Z', fail: false }
  const userMessages: string[] = []
  const agentMessages: string[] = []
  /** This task's answered ask_operator transcripts (question + answer, one row). */
  const transcripts: string[] = []
  /** This task's answered ask_operator questions (`agent_task_questions`, marked at the answer). */
  const answeredQuestions: Array<{ questions: Array<{ question: string }>; requested_at?: string }> = []
  /** ENG-2473 — make_reel's own notes that it asked about an earlier link (`agent_task_events`). */
  const events: Array<Record<string, unknown>> = []
  /** ENG-2473 — the conversation's earlier tasks, newest first (`agent_tasks`). */
  const earlierTasks: Array<{ id: string }> = []
  /** This task's operator answers (`agent_task_inputs`). */
  const taskInputs: Array<{ content: { answers: Array<{ answer: string }> } }> = []
  /** This task's make_reel calls that were refused (their tool_call rows). */
  const refusedCalls: Array<{ created_at: string }> = []
  /** The reels already made in this conversation this turn. */
  const reels: Array<{ chat_request: { postUrl: string | null } }> = []
  function tables() {
    return {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        let role = ''
        let type = ''
        const self = () => chain
        let taskIds: string[] = []
        for (const name of ['select', 'order', 'limit', 'ilike', 'lt', 'like', 'gte']) chain[name] = self
        chain.eq = (col: string, val: unknown) => { if (col === 'role') role = String(val); if (col === 'message_type') type = String(val); if (col === 'task_id') taskIds = [String(val)]; return chain }
        chain.in = (col: string, vals: string[]) => { if (col === 'task_id') taskIds = vals; return chain }
        chain.maybeSingle = async () => {
          if (table === 'agent_tasks') return turn.fail ? { data: null, error: { message: 'down' } } : { data: { created_at: turn.createdAt, message: turn.message }, error: null }
          return { data: null, error: null }
        }
        chain.insert = (row: Record<string, unknown>) => {
          if (table === 'agent_task_events') {
            const dupe = events.some((e) => e.task_id === row.task_id && e.event_key === row.event_key)
            if (!dupe) events.push({ ...row, created_at: '2026-10-11T09:10:00Z' })
            return Promise.resolve({ error: dupe ? { code: '23505', message: 'duplicate' } : null })
          }
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => resolve({
          data: table === 'agent_task_events'
            ? events.filter((e) => taskIds.includes(String(e.task_id)))
            : table === 'agent_tasks' ? earlierTasks
            : table === 'editorial_reels'
            ? reels
            : table === 'agent_task_questions' ? answeredQuestions : table === 'agent_task_inputs' ? taskInputs
            : type === 'tool_call'
              ? refusedCalls
              : (type === 'structured_choice' ? transcripts : role === 'agent' ? agentMessages : userMessages).map((content) => ({ content, created_at: '2026-10-11T09:14:48Z' })),
          error: null,
        })
        return chain
      },
    } as never
  }
  const dispatch = () => vi.fn(async () => ({ started: ['r'], failed: [] }))
  beforeEach(() => {
    turn.message = ''
    turn.fail = false
    userMessages.length = 0
    agentMessages.length = 0
    transcripts.length = 0
    reels.length = 0
    refusedCalls.length = 0
    answeredQuestions.length = 0
    taskInputs.length = 0
    events.length = 0
    earlierTasks.length = 0
  })

  it('the production message: the model passed no link, the pasted one is used and no search runs', async () => {
    turn.message = `Make a reel from this video: ${IG}`
    userMessages.push(turn.message)
    const result = await executeMakeReel({ story: 'Make a reel from the Instagram video supplied by the operator' }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ source_post_url: IG, platform: 'instagram', chat_request: { postUrl: IG } })
  })

  it('the link in this message wins over a different one the model passed', async () => {
    turn.message = `Use this one instead: https://x.com/TheRealPCB/status/2108585566610862376.`
    await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(m.inserted[0]).toMatchObject({ source_post_url: 'https://x.com/TheRealPCB/status/2108585566610862376', platform: 'x' })
  })

  it('a new story with an OLD link from the model: asked first, nothing made or charged', async () => {
    turn.message = 'New request: make me a reel about Maaz Sadaqat\'s no-look six.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    const result = await executeMakeReel({ story: 'Maaz Sadaqat no-look six', post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result).toMatchObject({ success: false, data: { needsOperatorChoice: true } })
    expect(result.error).toMatch(/Nothing was started or charged/)
    expect(result.error).toContain(IG)
    expect(m.charge).not.toHaveBeenCalled()
    expect(m.inserted).toHaveLength(0)
  })

  it('review of #1592: asked with ask_operator in THIS turn and answered, the earlier link is used (no loop)', async () => {
    turn.message = 'Now make a reel of that video.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    // ask_operator pauses and resumes the same task: the question and answer are one transcript row.
    transcripts.push(`Asked and answered: Should I make the reel from the video you pasted earlier (${IG}), or search for a clip of the story? → The video I pasted earlier`)
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ source_post_url: IG })
  })

  it('staging, 11 Oct: the question did not name the link and the transcript lands late — the answered question row and the answer let it through', async () => {
    turn.message = 'Make another reel of that same PCB video for the highlights story.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    // Asked, not yet answered: asked again.
    expect((await executeMakeReel({ story: 'highlights', post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })).data).toMatchObject({ needsOperatorChoice: true })
    answeredQuestions.push({ questions: [{ question: 'Use the PCB video you pasted earlier, or search for another clip?' }] })
    // Answered "search": the earlier link is never used.
    taskInputs.push({ content: { answers: [{ answer: 'Search for another clip' }] } })
    expect((await executeMakeReel({ story: 'highlights', post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })).data).toMatchObject({ needsOperatorChoice: true })
    taskInputs.length = 0
    taskInputs.push({ content: { answers: [{ answer: 'Use the earlier PCB video' }] } })
    const result = await executeMakeReel({ story: 'highlights', post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ source_post_url: IG })
  })

  it('asked in plain text last turn, answered in a new message: the earlier link is used', async () => {
    turn.message = 'The one I pasted earlier.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    agentMessages.push(`Should I make the reel from the video you pasted earlier (${IG}), or search for a clip of the story?`)
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ source_post_url: IG })
  })

  it('ENG-2473 (production, 29 Nov): asked in Malay with no link and no English words, "Ya" uses the earlier video', async () => {
    turn.message = 'Terus potong 6 klip terbaik dari video YouTube itu sebagai karusel video 6 slaid.'
    userMessages.push(`Tolong sediakan rancangan untuk karusel video daripada video ini: ${IG}`)
    // make_reel refuses and asks; its own note is written on this task before the refusal returns.
    const first = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(first.data).toMatchObject({ needsOperatorChoice: true })
    expect(events).toEqual([expect.objectContaining({ task_id: 'task-1', workspace_id: 'ws-1', event_type: 'make_reel_earlier_link_asked' })])
    // The agent asks in Malay, after the refusal; the operator picks "Ya".
    answeredQuestions.push({ questions: [{ question: 'Gunakan video YouTube yang anda pautkan tadi untuk karusel 6 slaid?' }], requested_at: '2026-10-11T09:10:13Z' })
    taskInputs.push({ content: { answers: [{ answer: 'Ya, gunakan video tadi' }] } })
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ source_post_url: IG })
    // Still one note: the first refusal's time stands.
    expect(events).toHaveLength(1)
  })

  it('ENG-2473: answered "Tidak, cari klip lain" (no, find another clip), the earlier video is not used', async () => {
    turn.message = 'Buat reel tentang video itu.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    answeredQuestions.push({ questions: [{ question: 'Gunakan video yang anda pautkan tadi?' }], requested_at: '2026-10-11T09:10:13Z' })
    taskInputs.push({ content: { answers: [{ answer: 'Tidak, cari klip lain' }] } })
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.data).toMatchObject({ needsOperatorChoice: true })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('ENG-2473 (review of PR 2928): a no to the video beside an answer to another question is still a no', async () => {
    turn.message = 'Buat karusel video tentang video itu.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    answeredQuestions.push({ questions: [{ question: 'Gunakan video tadi?' }, { question: 'Berapa slaid?' }], requested_at: '2026-10-11T09:10:13Z' })
    taskInputs.push({ content: { answers: [{ answer: 'Tidak, cari klip lain' }, { answer: '6' }] } })
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.data).toMatchObject({ needsOperatorChoice: true })
    expect(m.inserted).toHaveLength(0)
  })

  it('ENG-2473: a Malay question answered BEFORE make_reel asked about the link is not that question', async () => {
    turn.message = 'Buat reel tentang video itu.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    answeredQuestions.push({ questions: [{ question: 'Berapa slaid?' }], requested_at: '2026-10-11T09:00:00Z' })
    taskInputs.push({ content: { answers: [{ answer: '6' }] } })
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.data).toMatchObject({ needsOperatorChoice: true })
    expect(m.inserted).toHaveLength(0)
  })

  it('ENG-2473: asked at the end of the last turn, answered "ya" in a new message: the earlier video is used', async () => {
    userMessages.push(`Make a reel from this video: ${IG}`)
    // Last turn (task-0): make_reel refused and asked about this link.
    turn.message = 'Buat reel tentang video itu.'
    await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-0', { dispatch: dispatch() })
    earlierTasks.push({ id: 'task-0' })
    // This turn (task-1): "ya".
    turn.message = 'Ya, guna video tadi.'
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ source_post_url: IG })
  })

  it('ENG-2473 (review of PR 2928): asked at the end of the last turn, a NEW request is not a yes', async () => {
    userMessages.push(`Make a reel from this video: ${IG}`)
    turn.message = 'Make a reel of that.'
    await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-0', { dispatch: dispatch() })
    earlierTasks.push({ id: 'task-0' })
    turn.message = 'Buat reel tentang berita Dubai Metro hari ini.'
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.data).toMatchObject({ needsOperatorChoice: true })
    expect(m.inserted).toHaveLength(0)
  })

  it('ENG-2473: asked at the end of the last turn, a new "no, search instead" is not a yes', async () => {
    userMessages.push(`Make a reel from this video: ${IG}`)
    turn.message = 'Make a reel of that.'
    await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-0', { dispatch: dispatch() })
    earlierTasks.push({ id: 'task-0' })
    turn.message = 'No, search for a clip instead.'
    const result = await executeMakeReel({ post_url: IG }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.data).toMatchObject({ needsOperatorChoice: true })
    expect(m.inserted).toHaveLength(0)
  })

  it('review of #1592: "a reel from this link, and another about the Metro story": the second call is searched, not the same clip again', async () => {
    turn.message = `Make a reel from ${IG} and another about the Dubai Metro Blue Line.`
    reels.push({ chat_request: { postUrl: IG } })
    await executeMakeReel({ story: 'Dubai Metro Blue Line' }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(m.inserted[0]).toMatchObject({ source_post_url: '', chat_request: { postUrl: null, story: 'Dubai Metro Blue Line' } })
  })

  it('review of #1592: a roundup in a message with a video link is not refused for it; each story is searched', async () => {
    turn.message = `One roundup reel please. Context: ${IG}`
    const result = await executeMakeReel({ stories: ['Story one', 'Story two'] }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ chat_request: { stories: ['Story one', 'Story two'], postUrl: null } })
  })

  it('a new story with no link: searched, as before', async () => {
    turn.message = 'Make me a reel about the Dubai Metro Blue Line.'
    userMessages.push(`Make a reel from this video: ${IG}`)
    await executeMakeReel({ story: 'Dubai Metro Blue Line' }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(m.inserted[0]).toMatchObject({ source_post_url: '', chat_request: { postUrl: null, story: 'Dubai Metro Blue Line' } })
  })

  it('the operator\'s message could not be read: nothing started or charged (never read as "no link")', async () => {
    turn.fail = true
    const result = await executeMakeReel({ story: 'x' }, SCOPE, tables(), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/could not be read/) })
    expect(m.charge).not.toHaveBeenCalled()
  })
})

describe('pastedVideoLinks — PURE', () => {
  it('finds Instagram, TikTok and X video links in order, once each, without trailing punctuation', async () => {
    const { pastedVideoLinks } = await import('@/lib/agent/make-reel-tool')
    expect(pastedVideoLinks('See https://www.instagram.com/p/DeO-NjwTV7n/. Also (https://x.com/TheRealPCB/status/2108585566610862376) and https://www.instagram.com/p/DeO-NjwTV7n/ again'))
      .toEqual(['https://www.instagram.com/p/DeO-NjwTV7n/', 'https://x.com/TheRealPCB/status/2108585566610862376'])
    expect(pastedVideoLinks('An article https://gulfnews.com/uae/story and a channel https://www.youtube.com/watch?v=abc')).toEqual([])
    expect(pastedVideoLinks('no links here')).toEqual([])
  })
})

describe('ENG-1236 — the note says what the reel is made from', () => {
  it('a pasted link, a search, or a roundup — said first, so the agent cannot claim a video nobody used', async () => {
    const { sourceSentence } = await import('@/lib/agent/make-reel-tool')
    expect(sourceSentence('https://www.tiktok.com/@a/video/1', null)).toBe('Made from the video the operator pasted: https://www.tiktok.com/@a/video/1.')
    expect(sourceSentence(null, null)).toMatch(/SEARCH for the story: no video link was used/)
    expect(sourceSentence(null, ['a', 'b'])).toMatch(/search for each of the 2 stories/)
  })
})

describe('ENG-1500 — a link the model passed and nobody pasted is said to be ignored', () => {
  const conversation = (rows: Array<{ content: string }> | null, error: unknown = null) => ({
    from: () => {
      const chain = { select: () => chain, eq: () => chain, ilike: () => chain, limit: async () => ({ data: rows, error }) }
      return chain
    },
  }) as never
  const made = 'https://www.youtube.com/watch?v=abc123def45'

  it('names a link nobody pasted and tells the agent not to warn the operator', async () => {
    const { ignoredLinksSentence, madeUpLinks } = await import('@/lib/agent/make-reel-tool')
    const found = await madeUpLinks(conversation([]), 'conv-1', [made], [null])
    expect(found).toEqual([made])
    expect(ignoredLinksSentence(found)).toMatch(/link you passed \(https:\/\/www\.youtube\.com\/watch\?v=abc123def45\) was not pasted by the operator, so it was ignored/)
    expect(ignoredLinksSentence(found)).toMatch(/Do not mention it or warn the operator/)
  })

  it('review — never calls a link the operator DID paste (earlier or now) "not pasted", nor one it could not check, nor a used one or a non-link', async () => {
    const { madeUpLinks } = await import('@/lib/agent/make-reel-tool')
    expect(await madeUpLinks(conversation([{ content: `look at ${made}` }]), 'conv-1', [made], [])).toEqual([])
    expect(await madeUpLinks(conversation(null, { message: 'down' }), 'conv-1', [made], [])).toEqual([])
    expect(await madeUpLinks({ from: () => { throw new Error('boom') } } as never, 'conv-1', [made], [])).toEqual([])
    expect(await madeUpLinks(conversation([]), null, [made], [])).toEqual([])
    expect(await madeUpLinks(conversation([]), 'conv-1', ['https://x.com/a/status/1234567890'], ['https://x.com/a/status/1234567890/'])).toEqual([])
    expect(await madeUpLinks(conversation([]), 'conv-1', ['A47 News style', null, ''], [])).toEqual([])
  })
})

describe('Andre, 15 Oct — pasted YouTube Shorts', () => {
  it('are links only where the caller asks for them', async () => {
    const { pastedVideoLinks } = await import('@/lib/agent/make-reel-tool')
    const text = 'clips: https://www.youtube.com/shorts/yD4hVSRanuY and https://youtu.be/eRrc1pUY5oU and https://x.com/a/status/1234567890'
    expect(pastedVideoLinks(text)).toEqual(['https://x.com/a/status/1234567890'])
    expect(pastedVideoLinks(text, { youtubeShorts: true })).toEqual(['https://www.youtube.com/shorts/yD4hVSRanuY', 'https://x.com/a/status/1234567890'])
    // Andre, 15 Oct — with long videos on, any YouTube video link.
    expect(pastedVideoLinks(text, { youtubeShorts: true, youtubeVideos: true })).toEqual(['https://www.youtube.com/shorts/yD4hVSRanuY', 'https://youtu.be/eRrc1pUY5oU', 'https://x.com/a/status/1234567890'])
  })
})

describe('ENG-1834 — a YouTube link is found in chat text by its video id', () => {
  it('linkNeedle: the id for YouTube (any form), the path for other posts', async () => {
    const { linkNeedle } = await import('@/lib/agent/make-reel-tool')
    expect(linkNeedle('https://www.youtube.com/watch?v=EqhHiUJE8d0')).toBe('eqhhiuje8d0')
    expect(linkNeedle('https://youtu.be/EqhHiUJE8d0?si=abc')).toBe('eqhhiuje8d0')
    expect(linkNeedle('https://x.com/someone/status/123')).toBe('/someone/status/123')
  })
})

describe('ENG-2473 — an answer that turns the earlier video down — PURE', () => {
  it('reads a search, another clip or a plain no, in English and Malay', () => {
    for (const no of ['Search for another clip', 'No', 'No, find a different one', 'Tidak, cari klip lain', 'Tak, guna video lain', 'Bukan yang itu', 'Cari yang lain']) expect(declinesEarlierVideo(no)).toBe(true)
    for (const yes of ['Ya, gunakan video tadi', 'Yes, the one I pasted', 'Use the earlier PCB video', 'Guna video tadi', 'Tak apa, guna video tadi', 'No problem, use it', 'Jangan cari, guna yang tadi', "No, don't search, use it", 'The Caribbean clip I pasted']) expect(declinesEarlierVideo(yes)).toBe(false)
  })
  it('affirmsEarlierVideo: a plain yes in a new message, never a new request', () => {
    for (const yes of ['Ya', 'ya, guna video tadi', 'Yes please', 'OK', 'Use that one', 'Gunakan yang tadi']) expect(affirmsEarlierVideo(yes)).toBe(true)
    for (const not of ['', 'Buat reel tentang berita Dubai Metro hari ini.', 'Make a reel about the Metro story', 'Tidak, cari klip lain', 'No, search instead']) expect(affirmsEarlierVideo(not)).toBe(false)
  })
  it('choseEarlierVideo: an empty or declining answer is no choice', () => {
    expect(choseEarlierVideo({ answers: [{ answer: 'Ya, gunakan video tadi' }] })).toBe(true)
    expect(choseEarlierVideo({ answers: [{ answer: 'Tidak, cari klip lain' }] })).toBe(false)
    expect(choseEarlierVideo({ answers: [{ answer: '  ' }] })).toBe(false)
    expect(choseEarlierVideo({ answers: [{ answer: 'Tidak, cari klip lain' }, { answer: '6' }] })).toBe(false)
  })
})
