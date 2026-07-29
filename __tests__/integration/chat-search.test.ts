/**
 * `search_workspace_chats` — the SQL guarantees, against a real Postgres (ENG-120, U9).
 *
 * ─── Why a mocked route test cannot cover any of this ───
 *
 * `src/app/api/agent/[workspaceId]/search/route.test.ts` stubs `client.rpc(...)` and asserts the
 * route's post-processing. That is worth having — it proves the route passes `actor.workspaceId` and
 * not the raw param — but every guarantee that lives INSIDE the function body is invisible to it:
 * the R20 predicate, R21's deliberate absence of an archived filter, R25's tenancy scoping, and the
 * KTD6 grant. A stub returns whatever the test author wrote down. This repo has already been bitten
 * by exactly that (see the header of `promote-master-definitive.test.ts`: a mocked test passed
 * continuously for two months while the deployed function raised on every execution of that branch).
 *
 * So these assertions execute the real function.
 */
import { describe, it, expect, afterAll } from 'vitest'
import type { PoolClient } from 'pg'
import { asAdmin, asRole, closePool, pgErrorCode, seedUser, seedWorkspace } from './db'

afterAll(closePool)

/** A workspace with one conversation and a set of messages, ready to search. */
async function seedChat(
  db: PoolClient,
  opts: { title?: string; archived?: boolean } = {},
) {
  const owner = await seedUser(db, { isStaff: true })
  const ws = await seedWorkspace(db, owner)
  const { rows: conv } = await db.query<{ id: string }>(
    `INSERT INTO agent_conversations (workspace_id, started_by, title) VALUES ($1, $2, $3) RETURNING id`,
    [ws, owner, opts.title ?? 'Untitled thread'],
  )
  const conversationId = conv[0].id
  if (opts.archived) {
    await db.query(
      `UPDATE agent_conversations SET archived_at = now(), archived_by = $1 WHERE id = $2`,
      [owner, conversationId],
    )
  }
  return { owner, ws, conversationId }
}

async function addMessage(
  db: PoolClient,
  ws: string,
  conversationId: string,
  opts: { role: string; type: string; content: string; senderId?: string | null },
) {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO agent_messages (conversation_id, workspace_id, role, message_type, content, sender_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [conversationId, ws, opts.role, opts.type, opts.content, opts.senderId ?? null],
  )
  return rows[0].id
}

interface Hit {
  conversation_id: string
  title: string
  message_id: string | null
  snippet: string | null
  sender_id: string | null
  archived: boolean
}

async function search(db: PoolClient, ws: string, q: string, limit = 50): Promise<Hit[]> {
  const { rows } = await db.query<Hit>(
    `SELECT conversation_id, title, message_id, snippet, sender_id, archived
       FROM public.search_workspace_chats($1, $2, $3)`,
    [ws, q, limit],
  )
  return rows
}

describe('search_workspace_chats — R20: only human and agent TEXT turns are searchable', () => {
  it('a tool_call carrying the term does NOT match, while user and agent text DO', async () => {
    await asAdmin(async (db) => {
      const { ws, conversationId, owner } = await seedChat(db)
      const userId = await addMessage(db, ws, conversationId, {
        role: 'user', type: 'text', content: 'please research zeppelins', senderId: owner,
      })
      const agentId = await addMessage(db, ws, conversationId, {
        role: 'agent', type: 'text', content: 'found three zeppelins for you', senderId: null,
      })
      // Machine chatter that happens to contain the term — must stay out of results.
      await addMessage(db, ws, conversationId, {
        role: 'agent', type: 'tool_call', content: 'Calling research_topic(zeppelins)', senderId: null,
      })
      await addMessage(db, ws, conversationId, {
        role: 'system', type: 'error', content: 'zeppelins lookup failed', senderId: null,
      })
      await addMessage(db, ws, conversationId, {
        role: 'agent', type: 'status', content: 'thinking about zeppelins', senderId: null,
      })

      const ids = (await search(db, ws, 'zeppelins')).map((h) => h.message_id)

      expect(ids).toContain(userId)
      expect(ids).toContain(agentId) // R20 covers the AGENT side too, not just the human's
      expect(ids).toHaveLength(2)
    })
  })
})

describe('search_workspace_chats — R21: archived chats stay searchable, flagged', () => {
  it('returns a hit inside an ARCHIVED conversation with archived = true', async () => {
    // The inverse of #445's list filter. Copying `archived_at IS NULL` in here is, per the plan, the
    // single most likely way to break R21 — and it would look like a tidy-up.
    await asAdmin(async (db) => {
      const { ws, conversationId, owner } = await seedChat(db, { archived: true })
      await addMessage(db, ws, conversationId, {
        role: 'user', type: 'text', content: 'the quarterly narwhal report', senderId: owner,
      })

      const hits = await search(db, ws, 'narwhal')

      expect(hits).toHaveLength(1)
      expect(hits[0].archived).toBe(true)
    })
  })
})

describe('search_workspace_chats — KTD8: a title-only match has no message', () => {
  it('returns a null message_id and sender_id, with the title as the snippet', async () => {
    await asAdmin(async (db) => {
      const { ws, conversationId, owner } = await seedChat(db, { title: 'Okapi launch plan' })
      // A message that does NOT contain the term, so only the title can match.
      await addMessage(db, ws, conversationId, {
        role: 'user', type: 'text', content: 'unrelated body text', senderId: owner,
      })

      const hits = await search(db, ws, 'okapi')

      expect(hits).toHaveLength(1)
      expect(hits[0].conversation_id).toBe(conversationId)
      expect(hits[0].message_id).toBeNull()
      expect(hits[0].sender_id).toBeNull()
      expect(hits[0].snippet).toMatch(/Okapi/i)
    })
  })
})

describe('search_workspace_chats — R25: results never span workspaces', () => {
  it('a term present only in another workspace returns nothing', async () => {
    await asAdmin(async (db) => {
      const mine = await seedChat(db)
      const theirs = await seedChat(db)
      await addMessage(db, theirs.ws, theirs.conversationId, {
        role: 'user', type: 'text', content: 'confidential pangolin strategy', senderId: theirs.owner,
      })

      expect(await search(db, mine.ws, 'pangolin')).toHaveLength(0)
      // …and it IS findable from its own workspace, so the empty result above is scoping, not a
      // broken index.
      expect(await search(db, theirs.ws, 'pangolin')).toHaveLength(1)
    })
  })

  /**
   * REGRESSION (ce-code-review, PR #446). `agent_messages` carries TWO independent FKs —
   * `conversation_id → agent_conversations` and `workspace_id → client_workspaces` — with no
   * composite FK, CHECK or trigger tying a message's `workspace_id` to its conversation's. The
   * message arm originally filtered only `m.workspace_id = p_workspace_id` and joined conversations
   * without re-checking, so a row whose two columns disagreed leaked the FOREIGN conversation's id,
   * title and archived flag into the searcher's own results. Every application write path is
   * consistent today, so this held by convention only — and the committed baseline grants
   * `authenticated` enough to plant such a row directly through PostgREST.
   *
   * The arm now also filters `c.workspace_id`, which makes R25 hold by construction.
   */
  it('a message whose workspace_id disagrees with its conversation does not leak that conversation', async () => {
    await asAdmin(async (db) => {
      const attacker = await seedChat(db)
      const victim = await seedChat(db, { title: 'Victim private thread' })

      // The divergent row: the attacker's workspace_id, the victim's conversation_id.
      await addMessage(db, attacker.ws, victim.conversationId, {
        role: 'user', type: 'text', content: 'quokka', senderId: attacker.owner,
      })

      const hits = await search(db, attacker.ws, 'quokka')

      expect(hits).toHaveLength(0)
      expect(hits.map((h) => h.conversation_id)).not.toContain(victim.conversationId)
    })
  })
})

describe('search_workspace_chats — KTD6: callable by service_role only', () => {
  /**
   * The function takes a `workspace_id` PARAMETER. Granting it to `authenticated` would let any
   * signed-in user call it with an arbitrary workspace id and read another tenant's chats, bypassing
   * `resolveWorkspaceActor` entirely — which is why it diverges from the `search_news` precedent.
   *
   * Asserted here rather than trusted to the migration's footer because a future SIGNATURE change is
   * a DROP+CREATE, and that (unlike a plain CREATE OR REPLACE, measured on PG17) DOES re-trigger this
   * project's `ALTER DEFAULT PRIVILEGES … GRANT ALL ON FUNCTIONS TO anon, authenticated`.
   */
  it('the grant is service_role only — anon and authenticated hold no EXECUTE', async () => {
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ role: string; can: boolean }>(
        `SELECT r.rolname AS role,
                has_function_privilege(r.rolname,
                  'public.search_workspace_chats(uuid, text, int)', 'EXECUTE') AS can
           FROM pg_roles r
          WHERE r.rolname IN ('anon', 'authenticated', 'service_role')`,
      )
      const can = Object.fromEntries(rows.map((r) => [r.role, r.can]))
      expect(can.anon).toBe(false)
      expect(can.authenticated).toBe(false)
      expect(can.service_role).toBe(true)
    })
  })

  it('a direct call as authenticated is refused (42501)', async () => {
    const ws = await asAdmin(async (db) => (await seedChat(db)).ws)
    await expect(
      asRole('authenticated', null, (db) =>
        db.query(`SELECT * FROM public.search_workspace_chats($1, 'anything', 10)`, [ws])),
    ).rejects.toSatisfy((e) => pgErrorCode(e) === '42501')
  })
})

describe('search_workspace_chats — query handling', () => {
  it('a blank or stop-words-only query returns nothing, not everything', async () => {
    await asAdmin(async (db) => {
      const { ws, conversationId, owner } = await seedChat(db)
      await addMessage(db, ws, conversationId, {
        role: 'user', type: 'text', content: 'some searchable body', senderId: owner,
      })

      expect(await search(db, ws, '')).toHaveLength(0)
      expect(await search(db, ws, '   ')).toHaveLength(0)
      // "the" is a stop word: `websearch_to_tsquery` yields an empty tsquery. Returning the whole
      // workspace here would be the worst possible failure mode for a search box.
      expect(await search(db, ws, 'the')).toHaveLength(0)
    })
  })

  it('clamps the limit rather than trusting it', async () => {
    await asAdmin(async (db) => {
      const { ws, conversationId, owner } = await seedChat(db)
      for (let i = 0; i < 3; i += 1) {
        await addMessage(db, ws, conversationId, {
          role: 'user', type: 'text', content: `axolotl sighting ${i}`, senderId: owner,
        })
      }

      expect(await search(db, ws, 'axolotl', 1)).toHaveLength(1)
      // 0 and negatives clamp UP to 1 — never "no limit".
      expect(await search(db, ws, 'axolotl', 0)).toHaveLength(1)
      expect(await search(db, ws, 'axolotl', -5)).toHaveLength(1)
    })
  })
})
