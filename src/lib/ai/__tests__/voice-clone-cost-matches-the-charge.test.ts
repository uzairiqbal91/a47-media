/**
 * The credit cost the product SHOWS must equal the credit cost the database TAKES.
 *
 * `VOICE_CLONE_COST` is display and gating only — no call site passes it to the RPC — so nothing
 * fails loudly when it drifts from `reserve_voice_clone_credits`. It had drifted: the constant
 * said 2 while the function refused below 5 and deducted 5, so the "New voice clone — 2 credits"
 * button was enabled for anyone holding 2 to 4 credits and their click died on "Insufficient
 * credits".
 *
 * This reads the migration rather than restating the number, so the two cannot separate again.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { VOICE_CLONE_COST } from '@/lib/ai/voice-clones'

const MIGRATION = 'supabase/migrations/20260818000600_voice_clone_billing_ledger.sql'

describe('the shown clone price matches the charged clone price', () => {
  const sql = readFileSync(resolve(process.cwd(), MIGRATION), 'utf8')

  it('the ledger CHECK pins the same number the product quotes', () => {
    const match = /amount integer NOT NULL DEFAULT (\d+) CHECK \(amount = (\d+)\)/.exec(sql)
    expect(match, `${MIGRATION} no longer declares the ledger amount in the expected shape`).not.toBeNull()
    expect(Number(match![1])).toBe(VOICE_CLONE_COST)
    expect(Number(match![2])).toBe(VOICE_CLONE_COST)
  })

  it('the reservation refuses below, and deducts, that same number', () => {
    // Both spellings live inside `reserve_voice_clone_credits`; a change to either without the
    // other would charge a price no screen states.
    expect(sql).toContain(`v_balance < ${VOICE_CLONE_COST}`)
    expect(sql).toContain(`balance = c.balance - ${VOICE_CLONE_COST}`)
  })
})
