/**
 * Live Seedream 5.0 Pro multi-slide probe (QA-021/022 fix branch).
 *
 * Re-renders the FAILED 2026-08-13 QA run (Gold Prices, 7-slide copy already persisted) through
 * renderAiReferenceCarouselForRun — the branch's new default path. Bypasses the agent runtime
 * entirely: no agent_tasks row, so the prod reconciler (ENG-296) has nothing to reap, unlike a
 * local chat turn. Writes ONLY an additive content_render_variants row + CarouselVariants/ PNGs.
 *
 * Run: node --env-file=.env.local --import tsx scripts/live-render-qa-carousel.ts
 */
import { createClient } from '@supabase/supabase-js'
import { renderAiReferenceCarouselForRun } from '../src/lib/content/render-ai-reference-carousel'

const RUN_ID = 'aeaa34c3-a1e3-44a7-9638-5ae76046a6f3'
const WORKSPACE_ID = 'cca82c6b-ecfd-4717-876c-9dd1c582377a'

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Missing Supabase env (run with --env-file=.env.local)')
  const serviceClient = createClient(url, key, { auth: { persistSession: false } })

  const startedAt = Date.now()
  console.log(`[probe] rendering run ${RUN_ID} via ai_reference (default model)…`)
  const result = await renderAiReferenceCarouselForRun({
    runId: RUN_ID,
    serviceClient,
    expectedWorkspaceId: WORKSPACE_ID,
  })
  const elapsedS = Math.round((Date.now() - startedAt) / 1000)

  console.log('\n══ RESULT ══')
  console.log(JSON.stringify({
    ok: result.ok,
    rendered: result.rendered,
    total: result.total,
    elapsedS,
    variantId: result.variant?.id,
    variantStatus: result.variant?.status,
    model: result.variant?.model,
    error: result.error,
  }, null, 2))
  console.log('\n══ SLIDE URLS ══')
  for (const [index, slideUrl] of result.imageUrls.entries()) {
    console.log(`slide ${index + 1}: ${slideUrl}`)
  }
  process.exit(result.ok ? 0 : 1)
}

main().catch((error) => {
  console.error('[probe] failed:', error)
  process.exit(1)
})
