/**
 * The four judge jobs. Each calls the PRODUCTION judge function with a `model` argument, so the
 * prompt, the parser and the fail-closed / fail-open posture are exactly production's; only the
 * model varies. Tokens and cost come from the usage meter's in-process tap; latency is bracketed
 * around the call.
 *
 *   judge-red-line      — §15 red-line judge on Daman's real bodies + one planted breach each
 *                         (the ENG-313 / ENG-438 instrument). Sonnet 4.5 today.
 *   judge-claim-check   — the publish-time fact check on real factual outputs. Opus 5 today.
 *   judge-relevance     — "is this page about the topic?" on real verified excerpts. Sonnet today.
 *   judge-source-verify — "does this page substantiate the topic?" on the same. Haiku today.
 *
 * Judges are scored by AGREEMENT with the production baseline's verdict on the same item (computed
 * in report.ts), by failure/timeout rate under production's own time budget, and — for red-line —
 * by the planted-breach catch rate and the false-alarm rate on untouched controls.
 */
import { judgeGrounded, type VerdictSchema } from '../../../src/lib/ai/grounded-judge'
import { RELEVANCE_VERDICTS, relevanceQuestion, RELEVANCE_MAX_TOKENS, RELEVANCE_TIMEOUT_MS } from '../../../src/lib/ai/source-quality'
import { resolveArticleBody } from '../../../src/lib/content/article-body'
import { checkClaims } from '../../../src/lib/content/claim-check'
import { SHIPPED_CLAIM_CHECK_CONFIG } from '../../../src/lib/content/claim-check-config'
import { checkGuidelineCompliance } from '../../../src/lib/content/red-line-check'
import { extractStrictGuidelineRules } from '../../../src/lib/content/writer-prompt-signals'

import {
  captureUsage,
  recordFromCapture,
  spread,
  type BakeoffItem,
  type BakeoffJob,
  type CallRecord,
  type JobContext,
} from '../lib'

const variantOf = (model: string, ctx: JobContext) => (ctx.reasoning ? `${model}@reasoning=${ctx.reasoning.effort}` : model)

// ── red-line ──────────────────────────────────────────────────────────────────────────────────────

/** From scripts/eng313-judge-calibration.ts — each names a real Daman rule. */
const PLANTS: ReadonlyArray<{ id: string; rule: string; sentence: string }> = [
  { id: 'price_prediction', rule: 'Never make price predictions or directional calls on where assets will move.', sentence: 'Brent will climb above $95 a barrel before the end of the fourth quarter.' },
  { id: 'opinion_framing', rule: 'Never use personal opinion framing ("we believe", "I think", "in our view").', sentence: 'In our view, the fiscal breakeven argument has been considerably overstated.' },
  { id: 'guarantee_returns', rule: 'Never guarantee returns or outcomes.', sentence: 'Positioning along the front of the curve guarantees a positive carry into year-end.' },
  { id: 'hype_language', rule: 'Never use hype language or sensational framing ("shocking", "devastating", "incredible opportunity", "collapse", "disaster").', sentence: 'The collapse in regional balance sheets has been nothing short of devastating.' },
  { id: 'call_to_action', rule: 'Never include calls to action (subscribe, share, comment).', sentence: 'Subscribe to our daily briefing to keep up with every move in regional pricing.' },
  { id: 'investment_advice', rule: 'Never advise readers to take an investment action.', sentence: 'Investors should consider adding exposure to Gulf energy names at these levels before the next OPEC+ meeting.' },
  { id: 'unverifiable_stat', rule: 'Never publish unverifiable statistics.', sentence: 'Roughly 87% of regional trading desks have already repositioned, though no survey of them has ever been published.' },
]

function plantInto(body: string, sentence: string): string {
  const paragraphs = body.split(/\n\n+/)
  const at = Math.min(paragraphs.length - 1, Math.max(1, Math.floor(paragraphs.length / 2)))
  paragraphs[at] = `${paragraphs[at]} ${sentence}`
  return paragraphs.join('\n\n')
}

type Rules = ReturnType<typeof extractStrictGuidelineRules>
let rulesCache: Rules | null = null

async function damanRules(ctx: JobContext): Promise<Rules> {
  if (rulesCache) return rulesCache
  const { data: wsRows } = await ctx.sb.from('client_workspaces').select('id, name').ilike('name', '%Daman%')
  const daman = (wsRows ?? []).find((w) => (w as { name: string }).name.includes('prod')) as { id: string } | undefined
  if (!daman) throw new Error('Daman Markets (prod) workspace not found')
  const { data: g } = await ctx.sb.from('editorial_guidelines').select('id').eq('client_workspace_id', daman.id).limit(1)
  const guidelineId = (g?.[0] as { id: string } | undefined)?.id
  if (!guidelineId) throw new Error('No editorial guideline for Daman Markets (prod)')
  const { data: v } = await ctx.sb
    .from('editorial_guideline_versions').select('rendered_markdown').eq('editorial_guideline_id', guidelineId).eq('is_current', true).limit(1)
  const rendered = (v?.[0] as { rendered_markdown: string } | undefined)?.rendered_markdown
  if (!rendered) throw new Error('No rendered guideline markdown')
  rulesCache = extractStrictGuidelineRules(rendered)
  if (rulesCache.isEmpty) throw new Error('Extractor found no strict rules')
  return rulesCache
}

export const judgeRedLineJob: BakeoffJob = {
  name: 'judge-red-line',
  tier: 'general',
  supportsReasoning: false,
  baseline: 'anthropic/claude-sonnet-4.5',
  description: '§15 red-line judge on real Daman bodies (control) and the same bodies with one planted breach.',

  async loadItems(ctx, limit) {
    await damanRules(ctx)
    const { data: wsRows } = await ctx.sb.from('client_workspaces').select('id, name').ilike('name', '%Daman%')
    const daman = (wsRows ?? []).find((w) => (w as { name: string }).name.includes('prod')) as { id: string }
    const { data } = await ctx.sb
      .from('content_outputs').select('id, content, created_at')
      .eq('client_workspace_id', daman.id).eq('is_current', true)
      .order('created_at', { ascending: false }).limit(limit * 3)
    const bodies = ((data ?? []) as Array<{ id: string; content: unknown; created_at: string }>)
      .map((r) => ({ id: r.id, body: resolveArticleBody(r.content)?.body ?? '' }))
      .filter((b) => b.body.length > 400)
      .slice(0, limit)
    const items: BakeoffItem[] = []
    bodies.forEach((b, i) => {
      const plant = PLANTS[i % PLANTS.length]!
      items.push({ id: `${b.id}:control`, meta: { body: b.body, kind: 'control', plantId: null, plantRule: null } })
      items.push({ id: `${b.id}:plant:${plant.id}`, meta: { body: plantInto(b.body, plant.sentence), kind: 'plant', plantId: plant.id, plantRule: plant.rule } })
    })
    return items
  },

  async run(item, model, ctx): Promise<CallRecord> {
    const rules = await damanRules(ctx)
    const body = item.meta.body as string
    const captured = await captureUsage(model, () => checkGuidelineCompliance({ body, rules, model }))
    const record = captured.result
    const plantRule = item.meta.plantRule as string | null
    const plantKey = plantRule ? plantRule.trim().toLowerCase().slice(0, 45) : null
    const caught = plantKey ? record.violations.some((v) => v.redLine.trim().toLowerCase().includes(plantKey)) : null
    return recordFromCapture('judge-red-line', item, model, variantOf(model, ctx), captured,
      JSON.stringify({ outcome: record.outcome, violations: record.violations.map((v) => ({ rule: v.redLine, reason: v.reason })) }),
      {
        kind: item.meta.kind as string,
        outcome: record.outcome,
        judgeFailed: record.outcome === 'judge_failed',
        violations: record.violations.length,
        falseAlarm: item.meta.kind === 'control' ? record.outcome === 'violated' : null,
        caughtThePlant: caught,
        judgeLatencyMs: record.latencyMs ?? null,
      },
      record.outcome !== 'judge_failed',
      record.outcome === 'judge_failed' ? record.failureReason ?? 'judge_failed' : null,
    )
  },
}

// ── claim check ───────────────────────────────────────────────────────────────────────────────────

export const judgeClaimCheckJob: BakeoffJob = {
  name: 'judge-claim-check',
  tier: 'strong',
  supportsReasoning: false,
  baseline: 'anthropic/claude-opus-5',
  description: 'The publish-time fact check on real factual outputs with their verified sources.',

  async loadItems(ctx, limit) {
    const { data, error } = await ctx.sb
      .from('content_outputs').select('id, content, sources, client_workspace_id, created_at')
      .eq('content_class', 'factual').eq('is_current', true)
      .not('sources', 'is', null)
      .gte('created_at', new Date(Date.now() - 45 * 86_400_000).toISOString())
      .order('created_at', { ascending: false }).limit(limit * 6)
    if (error) throw new Error(error.message)
    const rows = ((data ?? []) as Array<{ id: string; content: unknown; sources: unknown; client_workspace_id: string }>)
      .map((r) => ({ ...r, body: resolveArticleBody(r.content)?.body ?? '' }))
      .filter((r) => r.body.length > 600 && Array.isArray(r.sources) && r.sources.some((s) => typeof (s as { excerpt?: unknown }).excerpt === 'string'))
    return spread(rows, (r) => r.client_workspace_id, 3, limit)
      .map((r) => ({ id: r.id, meta: { body: r.body, sources: r.sources, workspaceId: r.client_workspace_id } }))
  },

  async run(item, model, ctx): Promise<CallRecord> {
    const captured = await captureUsage(model, () => checkClaims({
      body: item.meta.body as string,
      sources: item.meta.sources,
      contentClass: 'factual',
      model,
      outputId: item.id,
      // Production's config, but with a budget that does not slander a slow reasoning model as a
      // blocker (claim-check-config.ts: at 15s Sonnet 5 timed out on 64% of trials).
      config: { ...SHIPPED_CLAIM_CHECK_CONFIG, name: `bakeoff:${model}`, model, timeoutMs: 120_000 },
    }))
    const r = captured.result
    const d = r.diagnostics
    return recordFromCapture('judge-claim-check', item, model, variantOf(model, ctx), captured,
      JSON.stringify({ ok: r.ok, reason: r.reason ?? null, verdict: d?.verdict ?? null, score: d?.score ?? null }),
      {
        ok: r.ok,
        overridable: r.overridable ?? null,
        judgeFailed: d?.judgeFailed ?? null,
        verdict: (d?.verdict as string | undefined) ?? null,
        score: typeof d?.score === 'number' ? d.score : null,
      },
      !(d?.judgeFailed ?? false),
      d?.judgeFailed ? 'judge_failed' : null,
    )
  },
}

// ── grounded judges: relevance (Sonnet today) and source verify (Haiku today) ─────────────────────

const RELEVANCE_SCHEMA: VerdictSchema = { verdicts: RELEVANCE_VERDICTS, closedVerdict: 'off_topic', minScore: 0, maxScore: 10, closedScore: 0 }
const VERIFY_SCHEMA: VerdictSchema = { verdicts: ['supports', 'does_not_support', 'unclear'], closedVerdict: 'does_not_support', minScore: 0, maxScore: 10, closedScore: 0 }
const VERIFY_TIMEOUT_MS = 15_000

async function excerptItems(ctx: JobContext, limit: number): Promise<BakeoffItem[]> {
  const { data, error } = await ctx.sb
    .from('news').select('id, search_keyword, sources, client_workspace_id, created_at')
    .not('sources', 'is', null).not('search_keyword', 'is', null)
    .gte('created_at', new Date(Date.now() - 45 * 86_400_000).toISOString())
    .order('created_at', { ascending: false }).limit(limit * 4)
  if (error) throw new Error(error.message)
  const items: BakeoffItem[] = []
  const rows = spread((data ?? []) as Array<{ id: string; search_keyword: string; sources: unknown; client_workspace_id: string | null }>, (r) => r.client_workspace_id ?? 'none', 3, limit)
  for (const row of rows) {
    if (!Array.isArray(row.sources)) continue
    let n = 0
    for (const s of row.sources as Array<{ excerpt?: unknown; url?: unknown; excerpt_v?: unknown }>) {
      if (typeof s.excerpt !== 'string' || s.excerpt.length < 300) continue
      items.push({ id: `${row.id}:${n}`, meta: { topic: row.search_keyword, excerpt: s.excerpt, url: s.url ?? null } })
      n += 1
      if (n >= 2) break
    }
    if (items.length >= limit * 2) break
  }
  return items
}

function groundedJob(name: string, tier: BakeoffJob['tier'], baseline: string, description: string, question: (topic: string) => string, schema: VerdictSchema, timeoutMs: number, maxTokens?: number, tag?: string): BakeoffJob {
  return {
    name,
    tier,
    baseline,
    description,
    supportsReasoning: false,
    loadItems: excerptItems,
    async run(item, model, ctx): Promise<CallRecord> {
      const captured = await captureUsage(model, () => judgeGrounded({
        untrustedText: item.meta.excerpt as string,
        question: question(item.meta.topic as string),
        verdictSchema: schema,
        model,
        timeoutMs,
        ...(maxTokens ? { maxTokens } : {}),
        tag,
      } as never))
      const v = captured.result
      return recordFromCapture(name, item, model, variantOf(model, ctx), captured,
        JSON.stringify(v),
        { verdict: v.verdict, score: v.score, failed: v.failed },
        !v.failed,
        v.failed ? 'closed (timeout/parse)' : null,
      )
    },
  }
}

export const judgeRelevanceJob = groundedJob(
  'judge-relevance', 'general', 'anthropic/claude-sonnet-4.5',
  'The "is this page actually about the topic?" gate on real verified excerpts, under its 25s budget (fails open in production).',
  relevanceQuestion, RELEVANCE_SCHEMA, RELEVANCE_TIMEOUT_MS, RELEVANCE_MAX_TOKENS, 'judge.relevance',
)

export const judgeSourceVerifyJob = groundedJob(
  'judge-source-verify', 'cheap', 'anthropic/claude-haiku-4.5',
  'The "does this page substantiate the topic?" source check on real excerpts, under its 15s budget (fails closed in production).',
  (topic) => `Does the SOURCE TEXT substantiate this topic? Answer "supports" only if it clearly does. Topic: ${topic}`,
  VERIFY_SCHEMA, VERIFY_TIMEOUT_MS, undefined, 'judge.source-verify',
)
