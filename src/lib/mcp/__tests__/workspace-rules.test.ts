/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'
import { suggestFromSources } from '@/lib/clients/writer-constraints-suggestion'
import { myBrandEdits, runMyBrand } from '../my-brand'
import { runWorkspaceBrand, type WorkspaceBrandDeps } from '../workspace-brand'
import { agreeWritingLimits, checkBrandRules, readBrandRules, readCurrentRules, type BrandRulesDeps } from '../workspace-rules'

/**
 * ENG-2149: a brand's Rules and Writing limits from chat. Nothing is agreed blind: the rules check
 * carries the rules' edit counter, the limits carry a fingerprint of what was shown.
 */
const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const service = {} as SupabaseClient
const WORKSPACE = { id: WS, name: 'Kettle & Co', onboarding_status: 'onboarded', brand_kit_id: 'kit-1', origin: 'chat' }

/** version_number 7 is the rebuild; version 12 is the edit counter every save moves. */
const RULES = { id: 'gv-7', version: 12, version_number: 7, rendered_markdown: '## Never\n- Mention competitors' }
const APPROVED_VOICE = { master_lens_md: '# Kettle & Co\nShort sentences. Never more than 18 words in a sentence.' }
const DRAFT_VOICE = { master_lens_md: '# Kettle & Co\nLong flowing sentences of up to 45 words.' }
const SUGGESTED = suggestFromSources({ voicePayload: APPROVED_VOICE, rulesMarkdown: RULES.rendered_markdown })

const state = (guideline: RulesReviewState['guideline']['kind'], writingRules: RulesReviewState['writingRules']['kind']) =>
  ({ guideline: { kind: guideline }, writingRules: { kind: writingRules } }) as RulesReviewState

function rulesDeps(over: Partial<BrandRulesDeps> = {}): BrandRulesDeps {
  return {
    reviewState: vi.fn(async () => state('never_reviewed', 'unconfirmed')),
    currentRules: vi.fn(async () => RULES),
    approveRules: vi.fn(async () => ({ status: 'ok' }) as never),
    loadLimits: vi.fn(async () => ({ status: 'unconfirmed', targetArticleWords: null }) as never),
    recordLimits: vi.fn(async () => ({ status: 'ok' }) as never),
    findLens: vi.fn(async () => ({ ok: true, lensId: 'lens-1' }) as never),
    approvedVoice: vi.fn(async () => ({ outcome: 'definitive', version: { id: 'lv-3', json_payload: APPROVED_VOICE } }) as never),
    displayName: vi.fn(async () => 'Ana'),
    earlierLimits: vi.fn(async () => null),
    ...over,
  }
}

async function basisOf(d: BrandRulesDeps): Promise<string> {
  const read = await readBrandRules(service, WS, false, d)
  return (read.writingLimits as { limitsBasis: string }).limitsBasis
}

describe('readBrandRules (ENG-2149)', () => {
  it("shows the rules' status and edit counter, and the limits suggested from the voice in force", async () => {
    const read = await readBrandRules(service, WS, false, rulesDeps())
    expect(read).toMatchObject({ checked: false, rulesVersion: 12, writingLimits: { agreed: false, suggested: SUGGESTED } })
    expect(read).not.toHaveProperty('text')
    expect(String(read.status)).toMatch(/Nobody has checked/)
    // The approved voice, not a newer draft, is what the suggestion is read from.
    expect(SUGGESTED).not.toEqual(suggestFromSources({ voicePayload: DRAFT_VOICE, rulesMarkdown: RULES.rendered_markdown }))
  })

  it('shows the rules text with includeRules, and the agreed values once agreed', async () => {
    const agreed = { ...SUGGESTED, maxSentenceWords: 30 }
    const d = rulesDeps({
      reviewState: vi.fn(async () => state('reviewed_current', 'confirmed_current')),
      loadLimits: vi.fn(async () => ({ status: 'confirmed', constraints: { ...agreed, confirmationCoverage: 'complete' }, targetArticleWords: null }) as never),
    })
    const read = await readBrandRules(service, WS, true, d)
    expect(read).toMatchObject({ checked: true, text: RULES.rendered_markdown, writingLimits: { agreed: true, values: agreed } })
  })

  it('shows an older agreement as agreed, keeping its own decisions', async () => {
    const legacy = { maxSentenceWords: 22, maxParagraphSentences: 2, forbidBodyQuestions: true, forbidBodyExclamations: false, articleMinWords: null, articleMaxWords: null }
    const d = rulesDeps({
      loadLimits: vi.fn(async () => ({ status: 'confirmed', constraints: { ...legacy, confirmationCoverage: 'legacy' }, targetArticleWords: null }) as never),
    })
    const read = await readBrandRules(service, WS, false, d)
    expect(read.writingLimits).toMatchObject({ agreed: true, values: { ...SUGGESTED, ...legacy } })
  })

  it("after a voice change, starts from the limits agreed for the previous voice (Andre, 19 Nov)", async () => {
    const previous = { maxSentenceWords: 18, forbidBodyQuestions: true }
    const d = rulesDeps({ earlierLimits: vi.fn(async () => previous) })
    const read = await readBrandRules(service, WS, false, d)
    expect(read.writingLimits).toMatchObject({
      agreed: false,
      suggested: { ...SUGGESTED, ...previous },
      note: expect.stringMatching(/agreed for the previous voice/),
    })
    await agreeWritingLimits(service, { workspaceId: WS, brandName: 'Kettle & Co', userId: USER, basis: (read.writingLimits as { limitsBasis: string }).limitsBasis, changes: {} }, d)
    expect(vi.mocked(d.recordLimits!).mock.calls[0]?.[1].values).toEqual({ ...SUGGESTED, ...previous })
  })

  it('says a failed read instead of failing the brand', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = await readBrandRules(service, WS, false, rulesDeps({ currentRules: vi.fn(async () => { throw new Error('down') }) }))
    expect(read).toEqual({ status: 'Could not be read just now.' })
    quiet.mockRestore()
  })
})

describe('readCurrentRules (ENG-2149)', () => {
  function db(parent: { data: unknown; error: unknown }, current?: { data: unknown; error: unknown }) {
    const chain = (result: unknown) => {
      const c: Record<string, unknown> = {}
      c.select = () => c
      c.eq = () => c
      c.is = () => c
      c.maybeSingle = async () => result
      return c
    }
    return { from: (table: string) => chain(table === 'editorial_guidelines' ? parent : current) } as unknown as SupabaseClient
  }

  it('throws on a failed read instead of reporting no rules', async () => {
    await expect(readCurrentRules(db({ data: null, error: { message: 'down' } }), WS)).rejects.toThrow('down')
    await expect(readCurrentRules(db({ data: { id: 'g' }, error: null }, { data: null, error: { message: 'down' } }), WS)).rejects.toThrow('down')
  })

  it('returns null only when there are genuinely no rules', async () => {
    await expect(readCurrentRules(db({ data: null, error: null }), WS)).resolves.toBeNull()
    await expect(readCurrentRules(db({ data: { id: 'g' }, error: null }, { data: RULES, error: null }), WS)).resolves.toEqual(RULES)
  })
})

describe('checkBrandRules (ENG-2149)', () => {
  const input = { workspaceId: WS, brandName: 'Kettle & Co', userId: USER, seenVersion: 12 }

  it('approves exactly the version read, by the person', async () => {
    const d = rulesDeps()
    expect(await checkBrandRules(service, input, d)).toEqual({ ok: true, text: "Kettle & Co's rules are marked checked." })
    expect(d.approveRules).toHaveBeenCalledWith(service, expect.objectContaining({
      versionId: 'gv-7', approverUserId: USER, approverDisplayName: 'Ana', expectedVersion: 12,
    }))
  })

  it('ENG-2209: asks the approval to confirm product lists, and says plainly what it did', async () => {
    const confirmed = rulesDeps({ approveRules: vi.fn(async () => ({
      status: 'ok', productLists: { confirmed: ['product_claims.supported_claims', 'product_offers.known_offers'], notConfirmed: [] },
    }) as never) })
    expect((await checkBrandRules(service, input, confirmed)).text).toBe(
      "Kettle & Co's rules are marked checked. The product claims and offers in them are confirmed, so the writer can use them.",
    )
    expect(confirmed.approveRules).toHaveBeenCalledWith(service, expect.objectContaining({ expectedVersion: 12, confirmProductLists: true }))

    const partly = rulesDeps({ approveRules: vi.fn(async () => ({
      status: 'already_approved',
      productLists: { confirmed: [], notConfirmed: [{ key: 'product_claims.supported_claims', reason: 'not_shown' }, { key: 'product_offers.known_offers', reason: 'invalid_value' }] },
    }) as never) })
    const text = (await checkBrandRules(service, input, partly)).text
    expect(text).toMatch(/claims were not confirmed because the rules text wasn't available: read the rules with includeRules first/)
    expect(text).toMatch(/offers were not confirmed because they are not saved as a list/)
  })

  it('ENG-2209: a failed approval write is a retry, never a half-done check', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = rulesDeps({ approveRules: vi.fn(async () => { throw new Error('write failed') }) })
    expect(await checkBrandRules(service, input, down)).toMatchObject({ ok: false, isError: true, text: expect.stringMatching(/Nothing was changed/) })
    quiet.mockRestore()
  })

  it('refuses an edit made after the read, even when the rebuild number did not move', async () => {
    const edited = rulesDeps({ currentRules: vi.fn(async () => ({ ...RULES, version: 13 })) })
    expect((await checkBrandRules(service, input, edited)).text).toMatch(/changed since they were read.*Nothing was changed/)
    expect(edited.approveRules).not.toHaveBeenCalled()
    const raced = rulesDeps({ approveRules: vi.fn(async () => ({ status: 'stale', currentVersion: 13, currentVersionId: 'gv-7' }) as never) })
    expect((await checkBrandRules(service, input, raced)).text).toMatch(/changed since they were read/)
  })

  it('refuses while rebuilding, says no rules when there are none, and retries a failed read', async () => {
    const rebuilding = rulesDeps({ reviewState: vi.fn(async () => state('rebuilding', 'unconfirmed')) })
    expect((await checkBrandRules(service, input, rebuilding)).text).toMatch(/being rebuilt/)
    const none = rulesDeps({ currentRules: vi.fn(async () => null) })
    expect((await checkBrandRules(service, input, none)).text).toMatch(/no rules yet/)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = rulesDeps({ currentRules: vi.fn(async () => { throw new Error('down') }) })
    expect(await checkBrandRules(service, input, down)).toMatchObject({ ok: false, isError: true, text: expect.stringMatching(/Try again/) })
    quiet.mockRestore()
    for (const d of [rebuilding, none, down]) expect(d.approveRules).not.toHaveBeenCalled()
  })
})

describe('agreeWritingLimits (ENG-2149)', () => {
  const input = (basis: string, changes = {}) => ({ workspaceId: WS, brandName: 'Kettle & Co', userId: USER, basis, changes })

  it('agrees the limits shown against the voice in force', async () => {
    const d = rulesDeps()
    const outcome = await agreeWritingLimits(service, input(await basisOf(d)), d)
    expect(outcome.ok).toBe(true)
    expect(d.recordLimits).toHaveBeenCalledWith(service, {
      workspaceId: WS, lensId: 'lens-1', versionId: 'lv-3', values: SUGGESTED, confirmedByUserId: USER, confirmedByName: 'Ana',
    })
  })

  it('changes only the numbers given, checked by the app rules', async () => {
    const d = rulesDeps()
    const basis = await basisOf(d)
    await agreeWritingLimits(service, input(basis, { maxSentenceWords: 18, articleMaxWords: 600 }), d)
    expect(vi.mocked(d.recordLimits!).mock.calls[0]?.[1].values).toEqual({ ...SUGGESTED, maxSentenceWords: 18, articleMaxWords: 600 })
    const refused = await agreeWritingLimits(service, input(basis, { maxSentenceWords: 400 }), d)
    expect(refused).toEqual({ ok: false, text: 'maxSentenceWords must be between 5 and 60. Nothing was changed.' })
    expect(d.recordLimits).toHaveBeenCalledTimes(1)
  })

  it('refuses limits that changed after they were shown', async () => {
    const d = rulesDeps()
    const basis = await basisOf(d)
    vi.mocked(d.currentRules!).mockResolvedValue({ ...RULES, version: 13, rendered_markdown: '## Limits\n- Sentences under 12 words' })
    vi.mocked(d.approvedVoice!).mockResolvedValue({ outcome: 'definitive', version: { id: 'lv-4', json_payload: DRAFT_VOICE } } as never)
    expect((await agreeWritingLimits(service, input(basis), d)).text).toMatch(/changed since they were shown/)
    expect(d.recordLimits).not.toHaveBeenCalled()
  })

  it("keeps an older agreement's own decisions when agreeing again", async () => {
    const legacy = { maxSentenceWords: 22, maxParagraphSentences: 2, forbidBodyQuestions: true, forbidBodyExclamations: false, articleMinWords: null, articleMaxWords: null }
    const d = rulesDeps({
      loadLimits: vi.fn(async () => ({ status: 'confirmed', constraints: { ...legacy, confirmationCoverage: 'legacy' }, targetArticleWords: null }) as never),
    })
    await agreeWritingLimits(service, input(await basisOf(d)), d)
    expect(vi.mocked(d.recordLimits!).mock.calls[0]?.[1].values).toEqual({ ...SUGGESTED, ...legacy })
  })

  it('refuses before the voice is approved, and never agrees over a failed read', async () => {
    const noVoice = rulesDeps({ approvedVoice: vi.fn(async () => ({ outcome: 'awaiting_promotion', version: null }) as never) })
    expect((await agreeWritingLimits(service, input('x'), noVoice)).text).toMatch(/voice is not approved yet/)
    const failed = rulesDeps({ loadLimits: vi.fn(async () => ({ status: 'read_failed', error: 'x', targetArticleWords: null }) as never) })
    expect(await agreeWritingLimits(service, input('x'), failed)).toMatchObject({ ok: false, isError: true })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rulesDown = rulesDeps({ currentRules: vi.fn(async () => { throw new Error('down') }) })
    expect(await agreeWritingLimits(service, input('x'), rulesDown)).toMatchObject({ ok: false, isError: true })
    quiet.mockRestore()
    for (const d of [noVoice, failed, rulesDown]) expect(d.recordLimits).not.toHaveBeenCalled()
  })
})

describe('my_brand rules actions (ENG-2149)', () => {
  function brandDeps(via: 'owner' | 'staff' | 'allowlist', rules: BrandRulesDeps): WorkspaceBrandDeps {
    return {
      resolveActor: vi.fn(async () => ({ ok: true, via, workspace: WORKSPACE })) as never,
      forbidExternal: vi.fn(async () => null),
      rules,
    }
  }

  it('lets the owner check the rules and agree the limits in one call', async () => {
    const rules = rulesDeps()
    const limitsBasis = await basisOf(rules)
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, checkRules: 12, writingLimits: { agree: true, limitsBasis, maxSentenceWords: 20 } }, brandDeps('owner', rules))
    expect(outcome.ok).toBe(true)
    expect(outcome.text).toMatch(/rules are marked checked\.\nKettle & Co's writing limits are agreed/)
    expect(vi.mocked(rules.recordLimits!).mock.calls[0]?.[1].values.maxSentenceWords).toBe(20)
  })

  it('keeps a review-only account, and an external one, to reading', async () => {
    const rules = rulesDeps()
    expect(await runWorkspaceBrand(service, USER, { workspaceId: WS, checkRules: 12 }, brandDeps('allowlist', rules)))
      .toEqual({ ok: false, text: 'This account can review this brand but not change it. Nothing was changed.' })
    const external = { ...brandDeps('owner', rules), forbidExternal: vi.fn(async () => ({ status: 403 }) as never) }
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, writingLimits: { agree: true, limitsBasis: 'x' } }, external)).ok).toBe(false)
    expect(rules.approveRules).not.toHaveBeenCalled()
    expect(rules.recordLimits).not.toHaveBeenCalled()
  })

  it('does not agree the limits when the rules check was refused', async () => {
    const rules = rulesDeps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, checkRules: 11, writingLimits: { agree: true, limitsBasis: await basisOf(rules) } }, brandDeps('staff', rules))
    expect(outcome.ok).toBe(false)
    expect(rules.recordLimits).not.toHaveBeenCalled()
  })

  it('keeps rules actions apart from look edits', async () => {
    const rules = rulesDeps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, checkRules: 12, colors: { primary: '#252623' } }, brandDeps('owner', rules))
    expect(outcome.text).toMatch(/in their own call/)
    expect(rules.approveRules).not.toHaveBeenCalled()
  })

  it('counts both as changes for a view-only connection, needs a workspaceId, and lets includeRules alone through', async () => {
    expect(myBrandEdits({ checkRules: 12 })).toBe(true)
    expect(myBrandEdits({ writingLimits: { agree: true, limitsBasis: 'x' } })).toBe(true)
    expect(await runMyBrand(service, USER, { checkRules: 12 })).toEqual({ ok: false, text: expect.stringMatching(/per brand.*Nothing was changed/) })
    expect(myBrandEdits({})).toBe(false)
  })
})
