/**
 * ENG-451 — make already-rendered AI carousels publishable again.
 *
 * `render-ai-reference-carousel.ts` hand-wrote its QA record instead of building it, and
 * `completeCarouselRenderVariant` took `unknown`, so the shape was never checked on the way in.
 * `readCarouselQaFromCarouselCopy` — the reader the publish and review routes use — cannot parse
 * it, and the gate reads unreadable evidence as NO evidence. Every ai_reference carousel rendered
 * since 2026-08-13 refuses to publish with `carousel_qa_required`, even with all of its images
 * present and the renderer's own verdict of `needs_review`.
 *
 * The code fix stops new ones. This repairs the existing rows so nobody has to re-render.
 *
 * It rebuilds the record through `buildAiReferenceCarouselQaSnapshot`, from what the render
 * already stored — its own per-slide reason codes, its own counts, its own timestamp. It does NOT
 * re-judge anything: a render that recorded a failure stays failed, and a render whose images are
 * short of the expected count stays blocked. The only thing that changes is that the gate can now
 * READ the verdict the render already reached.
 *
 * Both copies are written. `content_render_variants.qa_snapshot` is the source of truth;
 * `content_outputs.carousel_copy.render_metadata.qa_snapshot` is the projection the gate reads.
 * Repairing only the variant would leave the gate refusing until someone re-selected the variant —
 * and re-selection resets `review_status` to 'draft', un-approving work Andre has already approved.
 *
 *   npx dotenv-cli -e .env.local -- npx tsx scripts/eng451-repair-ai-carousel-qa.ts          # dry run
 *   npx dotenv-cli -e .env.local -- npx tsx scripts/eng451-repair-ai-carousel-qa.ts --apply  # write
 */
import { createClient } from '@supabase/supabase-js'

import {
  buildAiReferenceCarouselQaSnapshot,
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '../src/lib/content/carousel-qa-snapshot'

const APPLY = process.argv.includes('--apply')

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !serviceKey) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.')
const db = createClient(url, serviceKey, { auth: { persistSession: false } })

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Position-aligned image urls, preferring the slides the operator actually sees. */
function imageUrlsFor(carouselCopy: Record<string, unknown>, fallback: unknown): string[] {
  const slides = Array.isArray(carouselCopy.slides) ? carouselCopy.slides : []
  const fromSlides = slides.map((slide) => {
    const value = asRecord(slide).image_url
    return typeof value === 'string' ? value.trim() : ''
  })
  if (fromSlides.some((entry) => entry !== '')) return fromSlides
  return (Array.isArray(fallback) ? fallback : []).map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
}

type Repair = {
  contentOutputId: string
  variantId: string | null
  before: string
  after: string
  snapshot: ReturnType<typeof buildAiReferenceCarouselQaSnapshot>
}

async function main() {
  const repairs: Repair[] = []
  const skipped = { readable: 0, noSnapshot: 0, notCarousel: 0 }
  let scanned = 0
  let page = 0

  for (;;) {
    const { data, error } = await db
      .from('content_outputs')
      .select('id, carousel_copy, created_at')
      .eq('carousel_copy->render_metadata->>renderer', 'ai_reference')
      .order('id')
      .range(page * 500, page * 500 + 499)
    if (error) throw new Error(`content_outputs read failed: ${error.message}`)
    if (!data || data.length === 0) break
    page += 1

    for (const row of data) {
      scanned += 1
      const carouselCopy = asRecord(row.carousel_copy)
      if (!carouselRequiresQaEvidence(carouselCopy)) {
        skipped.notCarousel += 1
        continue
      }
      if (readCarouselQaFromCarouselCopy(carouselCopy)) {
        skipped.readable += 1
        continue
      }

      const stored = asRecord(asRecord(carouselCopy.render_metadata).qa_snapshot)
      if (Object.keys(stored).length === 0) {
        // Nothing was ever recorded. There is no verdict to make readable, and inventing one would
        // be the exact failure this gate exists to catch. Leave it for a re-render.
        skipped.noSnapshot += 1
        continue
      }

      // The variant row is the source of truth for the pixels and for the original render time.
      const { data: variantRow } = await db
        .from('content_render_variants')
        .select('id, run_id, image_urls, qa_snapshot, updated_at')
        .eq('content_output_id', row.id)
        .eq('method', 'ai_reference')
        .eq('is_selected', true)
        .maybeSingle()

      const variant = asRecord(variantRow)
      const imageUrls = imageUrlsFor(carouselCopy, variant.image_urls)
      const slidesInCopy = Array.isArray(carouselCopy.slides) ? carouselCopy.slides.length : 0
      const expectedRaw = typeof stored.expectedCount === 'number' ? stored.expectedCount : 0
      const expectedSlideCount = Math.max(1, expectedRaw || slidesInCopy || imageUrls.length)
      const rendered = imageUrls.filter((entry) => entry !== '').length

      // Preserve the render's OWN verdict. This script makes a record readable; it does not
      // re-judge a render, and it never upgrades a failure into a pass.
      const storedStatus = typeof stored.status === 'string' ? stored.status : ''
      const phase = storedStatus === 'failed' || rendered < expectedSlideCount ? 'failed' : 'complete'

      const snapshot = buildAiReferenceCarouselQaSnapshot({
        runId: typeof variant.run_id === 'string' && variant.run_id ? variant.run_id : `repaired:${row.id}`,
        contentOutputId: row.id as string,
        phase,
        expectedSlideCount,
        imageUrls,
        slides: Array.isArray(stored.slides) ? stored.slides : [],
        generatedAt:
          typeof variant.updated_at === 'string'
            ? variant.updated_at
            : typeof row.created_at === 'string'
              ? row.created_at
              : undefined,
      })

      repairs.push({
        contentOutputId: row.id as string,
        variantId: typeof variant.id === 'string' ? variant.id : null,
        before: `${storedStatus || 'unknown'} ${rendered}/${expectedSlideCount}`,
        after: `${snapshot.status}${carouselQaHasHardBlocker(snapshot) ? ' (still blocked)' : ' (publishable)'}`,
        snapshot,
      })
    }
    if (data.length < 500) break
  }

  const publishable = repairs.filter((repair) => !carouselQaHasHardBlocker(repair.snapshot))
  console.log(`scanned              ${scanned}`)
  console.log(`already readable     ${skipped.readable}`)
  console.log(`no snapshot at all   ${skipped.noSnapshot} (left alone — nothing to make readable)`)
  console.log(`not a carousel       ${skipped.notCarousel}`)
  console.log(`repairable           ${repairs.length}`)
  console.log(`  → publishable      ${publishable.length}`)
  console.log(`  → still blocked    ${repairs.length - publishable.length} (genuine render failures)`)
  for (const repair of repairs.slice(0, 5)) {
    console.log(`  sample ${repair.contentOutputId}  ${repair.before}  →  ${repair.after}`)
  }

  if (!APPLY) {
    console.log('\nDRY RUN — nothing written. Re-run with --apply.')
    return
  }

  let variantsWritten = 0
  let outputsWritten = 0
  const failures: string[] = []

  for (const repair of repairs) {
    if (repair.variantId) {
      const { error } = await db
        .from('content_render_variants')
        .update({ qa_snapshot: repair.snapshot })
        .eq('id', repair.variantId)
      if (error) failures.push(`variant ${repair.variantId}: ${error.message}`)
      else variantsWritten += 1
    }

    // Re-read carousel_copy immediately before the write so a concurrent render or edit is not
    // clobbered, and re-check readability so an already-repaired row is not written twice.
    const { data: fresh, error: readError } = await db
      .from('content_outputs')
      .select('carousel_copy')
      .eq('id', repair.contentOutputId)
      .single()
    if (readError || !fresh) {
      failures.push(`output ${repair.contentOutputId}: ${readError?.message ?? 'missing row'}`)
      continue
    }
    const carouselCopy = asRecord(fresh.carousel_copy)
    if (readCarouselQaFromCarouselCopy(carouselCopy)) continue

    const next = {
      ...carouselCopy,
      render_metadata: { ...asRecord(carouselCopy.render_metadata), qa_snapshot: repair.snapshot },
    }
    const { error } = await db
      .from('content_outputs')
      .update({ carousel_copy: next })
      .eq('id', repair.contentOutputId)
    if (error) failures.push(`output ${repair.contentOutputId}: ${error.message}`)
    else outputsWritten += 1
  }

  console.log(`\nvariants repaired    ${variantsWritten}`)
  console.log(`outputs repaired     ${outputsWritten}`)
  if (failures.length > 0) {
    console.log(`failures             ${failures.length}`)
    for (const failure of failures.slice(0, 20)) console.log(`  ${failure}`)
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
