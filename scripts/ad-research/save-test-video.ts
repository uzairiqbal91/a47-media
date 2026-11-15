/**
 * ENG-1943 — save one finished test video to Andre's Ad review page, with its AI check and cost.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/ad-research/save-test-video.ts \
 *     --video <ai_video_generations.id> --brand <w45-test-ember-roast | w45-test-stride | w45-test-lumen-dew> \
 *     [--source-ad <ad_library_items.id>] --template "Reveal" --hook "The bag opens on a cold brew pour" \
 *     [--platform tiktok] [--caption-cost-usd 0.01 | --caption-cost-usd unknown] [--plan plan.json] [--apply]
 *
 * Instead of `--brand`, pass `--workspace <client_workspaces.id> --category <coffee | sneakers | skincare>`
 * to save to any existing workspace. `--source-ad` is optional: a `make_ad` ad copies no competitor ad.
 *
 * Production (ENG-1943, Andre's "OK B", 12 Nov): add `--production`, with NEXT_PUBLIC_SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY set to the production project. Only the production project is accepted,
 * the workspace must be marked as a test workspace (`is_test`) and staff-owned, and `--apply` asks a
 * person at a terminal to type "production" before it writes (a piped answer is refused).
 * Without `--production` the script refuses every project but staging.
 *
 * Without `--apply` it checks everything it can for free and prints the row it would save. It does
 * not run the AI check (that is the paid part) or write anything.
 *
 * With `--apply` it runs the AI check (`reviewAdVideo`, about $0.005) and inserts one `ad_test_videos`
 * row. `--plan` saves the `plan_ad` output (brief, shots, captions, spoken lines, both prompts) with it
 * (ENG-1959). Cost = the generation's vendor cost (`workspace_cost_ledger`; for a captioned file, its
 * clean clip's, through `parent_video_id`) + the check + the captions step
 * when there was one; null when any part is unknown, never 0. Running it again for the same video
 * does nothing: no second row and no second check.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { reviewAdVideo, type AdPlatform } from '../../src/lib/ads/ad-review'
import { loadAdReviewBrand } from '../../src/lib/ads/ad-review-brand'
import { findAdTemplate } from '../../src/lib/ads/ad-templates'
import { WEEK45_TEST_BRANDS, assertSaveTargetUrl } from './test-brands'
import {
  PRODUCTION_CONFIRM_WORD,
  adTestVideoRow,
  assertProductionTestWorkspace,
  brandCategoryOf,
  costGenerationId,
  generationCostFromLedger,
  parsePlanJson,
  productionConfirmationAllowed,
  productionConfirmed,
  saveTestVideo,
  type AdTestVideoRow,
  type BrandCategory,
  type GenerationCostRow,
  type SaveTestVideoInput,
  type SavedTestVideo,
} from './test-video-row'

const VIDEO_BUCKET = 'ai_videos'
const PLATFORMS: readonly AdPlatform[] = ['tiktok', 'reels', 'shorts', 'meta_feed']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function requiredUuid(name: string): string {
  const value = arg(name)
  if (!value || !UUID.test(value)) throw new Error(`Pass --${name} <id>.`)
  return value
}

function optionalUuid(name: string): string | null {
  if (!process.argv.includes(`--${name}`)) return null
  return requiredUuid(name)
}

/** `--workspace <id> --category <name>`, or a Week 45 `--brand` slug. On production the name must say "test". */
async function resolveWorkspace(
  service: SupabaseClient,
  production: boolean,
): Promise<{ id: string; name: string; category: BrandCategory }> {
  const byId = process.argv.includes('--workspace')
  if (byId && process.argv.includes('--brand')) throw new Error('Pass --workspace or --brand, not both.')
  if (!byId && process.argv.includes('--category')) throw new Error('--category goes with --workspace. A --brand sets its own category.')
  const spec = byId ? null : WEEK45_TEST_BRANDS.find((brand) => brand.slug === arg('brand'))
  if (!byId && !spec) {
    throw new Error(`Pass --brand ${WEEK45_TEST_BRANDS.map((brand) => brand.slug).join(' | ')}, or --workspace <id> --category <name>.`)
  }
  const category = spec ? spec.category : brandCategoryOf(arg('category'))
  const query = service.from('client_workspaces').select('id, name, is_test, created_by').is('archived_at', null)
  const { data, error } = await (spec ? query.eq('slug', spec.slug) : query.eq('id', requiredUuid('workspace'))).maybeSingle()
  if (error) throw new Error(`Workspace lookup failed: ${error.message}`)
  const workspace = data as { id: string; name: string | null; is_test: boolean | null; created_by: string | null } | null
  if (!workspace) throw new Error(spec ? `Workspace ${spec.slug} was not found. Run setup-test-brands.ts first.` : 'That workspace was not found.')
  if (!production) return { id: workspace.id, name: workspace.name ?? '', category }
  let staffOwned = false
  if (workspace.created_by) {
    const { data: staff, error: staffError } = await service.rpc('is_staff', { uid: workspace.created_by })
    if (staffError) throw new Error(`Owner check failed: ${staffError.message}`)
    staffOwned = staff === true
  }
  const name = assertProductionTestWorkspace({ name: workspace.name, isTest: workspace.is_test === true, staffOwned })
  return { id: workspace.id, name, category }
}

/** `--production --apply` writes only after the person types the word. A closed stdin is a no. */
async function confirmProductionWrite(summary: string): Promise<boolean> {
  if (!productionConfirmationAllowed(process.stdin.isTTY)) {
    console.log('PRODUCTION writes need a person at the keyboard: run this in a terminal and type the word. Nothing written.')
    return false
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log(summary)
    return productionConfirmed(await prompt.question(`Type "${PRODUCTION_CONFIRM_WORD}" to write to the PRODUCTION database: `))
  } catch {
    return false
  } finally {
    prompt.close()
  }
}

async function planFile(): Promise<Record<string, unknown> | undefined> {
  const path = arg('plan')
  if (path === undefined && !process.argv.includes('--plan')) return undefined
  if (!path || path.startsWith('--')) throw new Error('Pass --plan <plan.json>.')
  return parsePlanJson(await readFile(path, 'utf8'))
}

function captionCost(): number | null | undefined {
  const raw = arg('caption-cost-usd')
  if (raw === undefined) return undefined
  if (raw === 'unknown') return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new Error('--caption-cost-usd takes a dollar amount or "unknown".')
  return value
}

type Generation = {
  id: string
  parent_video_id: string | null
  publisher_id: string
  status: string
  storage_provider: string | null
  storage_path: string | null
  client_workspace_id: string | null
}

async function loadGeneration(service: SupabaseClient, id: string): Promise<Generation> {
  const { data, error } = await service
    .from('ai_video_generations')
    .select('id, parent_video_id, publisher_id, status, storage_provider, storage_path, client_workspace_id')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(`Video lookup failed: ${error.message}`)
  const generation = data as Generation | null
  if (!generation) throw new Error(`Video ${id} was not found.`)
  if (generation.status !== 'completed') throw new Error(`Video ${id} is ${generation.status}, not finished.`)
  if (generation.storage_provider !== 'supabase' || !generation.storage_path) {
    throw new Error(`Video ${id} is not in the ai_videos bucket, so Ad review could not play it.`)
  }
  const { data: staff, error: staffError } = await service.rpc('is_staff', { uid: generation.publisher_id })
  if (staffError || staff !== true) throw new Error(`Video ${id} was not made by a staff account. Stopping.`)
  return generation
}

async function generationCostUsd(service: SupabaseClient, id: string): Promise<number | null> {
  const { data, error } = await service
    .from('workspace_cost_ledger')
    .select('cost_usd, basis, provider, created_at')
    .eq('external_id', id)
    .eq('operation', 'video_generation')
  if (error) throw new Error(`Cost lookup failed: ${error.message}`)
  return generationCostFromLedger((data ?? []) as GenerationCostRow[])
}

async function findSaved(service: SupabaseClient, videoGenerationId: string): Promise<SavedTestVideo | null> {
  const { data, error } = await service
    .from('ad_test_videos')
    .select('id, ai_check, cost_usd')
    .eq('video_generation_id', videoGenerationId)
    .maybeSingle()
  if (error) throw new Error(`Ad review lookup failed: ${error.message}`)
  return (data as SavedTestVideo | null) ?? null
}

async function insertRow(service: SupabaseClient, row: AdTestVideoRow) {
  const { data, error } = await service
    .from('ad_test_videos')
    .upsert(row, { onConflict: 'video_generation_id', ignoreDuplicates: true })
    .select('id')
  if (error) throw new Error(`Could not save to Ad review: ${error.message}`)
  const inserted = ((data ?? []) as Array<{ id: string }>)[0]
  if (inserted) return { id: inserted.id, inserted: true }
  const existing = await findSaved(service, row.video_generation_id)
  if (!existing) throw new Error('The row was neither saved nor found.')
  return { id: existing.id, inserted: false }
}

async function main() {
  const production = process.argv.includes('--production')
  const url = assertSaveTargetUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, production)
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set.')
  const apply = process.argv.includes('--apply')
  const service = createClient(url, key, { auth: { persistSession: false } })

  const videoGenerationId = requiredUuid('video')
  const sourceAdItemId = optionalUuid('source-ad')
  const template = findAdTemplate(arg('template') ?? '')
  if (!template) throw new Error('Pass --template with an ad template name or id, e.g. "Reveal".')
  const hook = arg('hook') ?? ''
  const platform = (arg('platform') ?? 'tiktok') as AdPlatform
  if (!PLATFORMS.includes(platform)) throw new Error(`--platform must be one of ${PLATFORMS.join(', ')}.`)

  const workspace = await resolveWorkspace(service, production)
  const workspaceId = workspace.id

  if (sourceAdItemId) {
    const { data: sourceAd, error: adError } = await service
      .from('ad_library_items')
      .select('id')
      .eq('id', sourceAdItemId)
      .maybeSingle()
    if (adError || !sourceAd) throw new Error(`Source ad ${sourceAdItemId} is not in the ad library.`)
  }

  const generation = await loadGeneration(service, videoGenerationId)
  if (generation.client_workspace_id && generation.client_workspace_id !== workspaceId) {
    throw new Error(`Video ${videoGenerationId} belongs to another workspace. Stopping.`)
  }

  const input: SaveTestVideoInput = {
    videoGenerationId,
    workspaceId,
    brandCategory: workspace.category,
    sourceAdItemId,
    template: template.name,
    hook,
    captionCostUsd: captionCost(),
    costVideoGenerationId: costGenerationId(generation),
    plan: await planFile(),
  }
  const saved = await findSaved(service, videoGenerationId)

  if (!apply) {
    const costId = input.costVideoGenerationId ?? videoGenerationId
    const generationUsd = await generationCostUsd(service, costId)
    console.log(saved
      ? `Already saved as ${saved.id}${saved.ai_check == null ? ' (no AI check yet; --apply adds it)' : '. --apply would do nothing.'}`
      : 'DRY RUN. --apply would run the AI check (about $0.005) and save this row:')
    console.log(JSON.stringify({ ...adTestVideoRow(input, null, null), ai_check: '(from the check)', plan: input.plan ? '(from --plan)' : null, cost_usd: `generation $${generationUsd ?? 'unknown'} (ledger of ${costId}) + check + captions` }, null, 2))
    return
  }

  if (production && !(saved && saved.ai_check != null)) {
    const confirmed = await confirmProductionWrite(
      `PRODUCTION: save video ${videoGenerationId} to "${workspace.name}" Ad review, after a paid AI check (about $0.005).`,
    )
    if (!confirmed) {
      console.log('Not confirmed. Nothing written, nothing paid.')
      return
    }
  }

  const tempDir = await mkdtemp(join(tmpdir(), 'ad-test-video-'))
  try {
    const result = await saveTestVideo({
      findSaved: () => findSaved(service, videoGenerationId),
      generationCostUsd: (id) => generationCostUsd(service, id),
      runCheck: async () => {
        const { data: blob, error } = await service.storage.from(VIDEO_BUCKET).download(generation.storage_path as string)
        if (error || !blob) throw new Error(`Could not read the video file: ${error?.message ?? 'empty'}`)
        const videoPath = join(tempDir, 'video.mp4')
        await writeFile(videoPath, Buffer.from(await blob.arrayBuffer()))
        const brand = await loadAdReviewBrand(service, workspaceId)
        return reviewAdVideo({ videoPath, brand, platform, workspaceId })
      },
      insert: (row) => insertRow(service, row),
      updateCheck: async (id, patch) => {
        const { data, error } = await service
          .from('ad_test_videos')
          .update(patch)
          .eq('id', id)
          .is('ai_check', null)
          .select('id')
        if (error) throw new Error(`Could not add the AI check: ${error.message}`)
        return ((data ?? []) as Array<{ id: string }>).length > 0
      },
    }, input)
    if (result.outcome === 'already_saved') {
      console.log(`Already saved as ${result.id}. Nothing done, nothing paid.`)
      return
    }
    if (result.outcome === 'check_not_stored') {
      console.log(`The check for ${result.id} was not stored. Another run may have saved one first. Run again only if the row still has no check.`)
      return
    }
    const check = result.row.ai_check
    console.log(`${result.outcome === 'race_lost' ? 'Another run saved it first' : 'Saved'}: ${result.id}`)
    console.log(`AI check: ${check?.overall.toUpperCase()} (${check?.reason})`)
    console.log(`Cost: ${result.row.cost_usd == null ? 'unknown' : `$${result.row.cost_usd.toFixed(4)}`}`)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
