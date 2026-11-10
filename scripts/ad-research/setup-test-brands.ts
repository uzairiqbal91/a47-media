/**
 * ENG-1947 — set up the 3 Week 45 test brands on STAGING: one client workspace each, its brand kit
 * (colours, fonts, tone, look) and one made-up product image in the staff owner's library.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/ad-research/setup-test-brands.ts
 *       dry run: prints what it would do and the image quote, writes nothing
 *   … --apply            writes the workspaces, brand kits and fonts
 *   … --apply --images   also makes any missing product image (GPT Image, billed to the owner as usual)
 *
 * Staging only (refuses any other Supabase URL). Running it again creates nothing new:
 *   - the workspace is found by its slug
 *   - the brand kit is the workspace's own (`client_workspaces.brand_kit_id`)
 *   - a font choice is an upsert on (brand_kit_id, role)
 *   - the product image is found by its brand kit picture's caption, and the image route's
 *     idempotency key replays the first image if a run stopped half way
 *   - the look is the style set with the fixture's look name
 *
 * The writes follow the app's own brand setup: `POST /api/workspaces` (the workspace),
 * `POST /api/w/[id]/brand-kit` (the kit), `PUT /api/w/[id]/brand-kit/fonts` (font choices),
 * `persistAsset` (the kit picture), `createReferenceSet` + `selectReferenceSetAsStyle` (the look).
 * The image goes through MCP `start_image` (`startImage`), so its cost and usage rows are normal.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { loadAdReviewBrand } from '../../src/lib/ads/ad-review-brand'
import { createReferenceSet, selectReferenceSetAsStyle } from '../../src/lib/brand/reference-sets'
import { brandChosenSetId } from '../../src/lib/brand/style-set-gallery'
import { BRAND_KIT_BUCKET, persistAsset } from '../../src/lib/ingest/mirror-images'
import { STORAGE_BUCKET } from '../../src/lib/ai/ai-image-models'
import { GPT_IMAGE_HOLD_COST_USD } from '../../src/lib/usage/prices'
import {
  PRODUCT_CAPTION_PREFIX,
  PRODUCT_IMAGE,
  WEEK45_TEST_BRANDS,
  assertStagingUrl,
  brandColorsOf,
  fontFamilyOf,
  imageIdFromCaption,
  productCaption,
  productImageIdempotencyKey,
  workspaceNameOf,
  type TestBrandFixture,
  type TestBrandSpec,
} from './test-brands'

const OWNER_EMAIL = 'ken@a47.ae'
const SPEND_CAP_USD = 0.5
const FIXTURE_DIR = join(process.cwd(), 'scripts/ad-review-fixtures')

const apply = process.argv.includes('--apply')
const makeImages = process.argv.includes('--images')

type Workspace = { id: string; name: string; slug: string; created_by: string; brand_kit_id: string | null }

async function findOwner(service: SupabaseClient): Promise<string> {
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new Error(`Could not read users: ${error.message}`)
    const user = data.users.find((u) => u.email?.toLowerCase() === OWNER_EMAIL)
    if (user) {
      const { data: staff, error: staffError } = await service.rpc('is_staff', { uid: user.id })
      if (staffError || staff !== true) throw new Error(`${OWNER_EMAIL} is not a staff account on staging. Stopping.`)
      return user.id
    }
    if (data.users.length < 200) break
  }
  throw new Error(`${OWNER_EMAIL} was not found on staging. Stopping.`)
}

async function findWorkspace(service: SupabaseClient, slug: string): Promise<Workspace | null> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('id, name, slug, created_by, brand_kit_id')
    .eq('slug', slug)
    .maybeSingle()
  if (error) throw new Error(`Workspace lookup failed: ${error.message}`)
  return (data as Workspace | null) ?? null
}

/** `POST /api/workspaces`, as the staff owner, flagged as a test client. */
async function ensureWorkspace(service: SupabaseClient, ownerId: string, spec: TestBrandSpec, fixture: TestBrandFixture) {
  const found = await findWorkspace(service, spec.slug)
  if (found) {
    if (found.created_by !== ownerId) throw new Error(`${spec.slug} exists but is not owned by ${OWNER_EMAIL}. Stopping.`)
    return { workspace: found, created: false }
  }
  if (!apply) return { workspace: null, created: false }
  const { data, error } = await service
    .from('client_workspaces')
    .insert({
      name: workspaceNameOf(fixture),
      slug: spec.slug,
      lens_id: null,
      brand_kit_id: null,
      agent_config: {},
      created_by: ownerId,
      am_user_id: ownerId,
      onboarding_status: 'onboarding',
      is_test: true,
    })
    .select('id, name, slug, created_by, brand_kit_id')
    .single()
  if (error || !data) throw new Error(`Could not create ${spec.slug}: ${error?.message ?? 'no row'}`)
  return { workspace: data as Workspace, created: true }
}

/** `POST /api/w/[id]/brand-kit`: colours and the tone (the kit's guidelines text). */
async function ensureBrandKit(service: SupabaseClient, workspace: Workspace, fixture: TestBrandFixture): Promise<string> {
  const colors = brandColorsOf(fixture)
  const guidelines = fixture.tone ?? null
  if (workspace.brand_kit_id) {
    const { error } = await service
      .from('brand_kits')
      .update({ colors, guidelines, updated_at: new Date().toISOString() })
      .eq('id', workspace.brand_kit_id)
    if (error) throw new Error(`Could not update the brand kit: ${error.message}`)
    return workspace.brand_kit_id
  }
  const { data, error } = await service
    .from('brand_kits')
    .insert({ client_workspace_id: workspace.id, colors, templates: [], guidelines, avatar_url: null })
    .select('id')
    .single()
  if (error || !data) throw new Error(`Could not create the brand kit: ${error?.message ?? 'no row'}`)
  const brandKitId = (data as { id: string }).id
  const { error: linkError } = await service
    .from('client_workspaces')
    .update({ brand_kit_id: brandKitId })
    .eq('id', workspace.id)
  if (linkError) throw new Error(`Could not link the brand kit: ${linkError.message}`)
  workspace.brand_kit_id = brandKitId
  return brandKitId
}

/** `PUT /api/w/[id]/brand-kit/fonts`: a manual pick from the system font catalog. */
async function ensureFonts(service: SupabaseClient, ownerId: string, workspace: Workspace, brandKitId: string, fixture: TestBrandFixture) {
  const picked: string[] = []
  for (const role of ['heading', 'body'] as const) {
    const family = fontFamilyOf(fixture.fonts[role])
    if (!family) continue
    const { data: font, error } = await service
      .from('system_font_catalog')
      .select('id, family_name')
      .eq('status', 'active')
      .ilike('family_name', family)
      .eq('font_style', 'normal')
      .order('font_weight', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(`Font catalog read failed: ${error.message}`)
    if (!font) throw new Error(`"${family}" is not in the staging font catalog. Stopping.`)
    const { error: upsertError } = await service.from('brand_kit_font_selections').upsert({
      brand_kit_id: brandKitId,
      client_workspace_id: workspace.id,
      role,
      system_font_id: (font as { id: string }).id,
      uploaded_font_id: null,
      selection_source: 'manual',
      match_confidence: 1,
      detection_metadata: {},
      created_by: ownerId,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'brand_kit_id,role' })
    if (upsertError) throw new Error(`Could not save the ${role} font: ${upsertError.message}`)
    picked.push(`${role}=${(font as { family_name: string }).family_name}`)
  }
  return picked
}

type ProductPicture = { assetId: string; imageGenerationId: string }

async function findProductPicture(service: SupabaseClient, brandKitId: string): Promise<ProductPicture | null> {
  const { data, error } = await service
    .from('brand_kit_assets')
    .select('id, caption')
    .eq('brand_kit_id', brandKitId)
    .like('caption', `${PRODUCT_CAPTION_PREFIX}%`)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`Brand kit picture lookup failed: ${error.message}`)
  const row = data as { id: string; caption: string | null } | null
  const imageGenerationId = imageIdFromCaption(row?.caption)
  return row && imageGenerationId ? { assetId: row.id, imageGenerationId } : null
}

/** MCP `start_image` as the owner, then the finished file copied into the brand kit's pictures. */
async function makeProductPicture(
  service: SupabaseClient,
  ownerId: string,
  workspace: Workspace,
  brandKitId: string,
  spec: TestBrandSpec,
): Promise<ProductPicture> {
  const { startImage } = await import('../../src/lib/mcp/start-media')
  const started = await startImage(ownerId, {
    prompt: spec.productPrompt,
    model: PRODUCT_IMAGE.model,
    quality: PRODUCT_IMAGE.quality,
    shape: PRODUCT_IMAGE.shape,
    idempotencyKey: productImageIdempotencyKey(spec.slug),
  })
  const imageGenerationId = started.item?.id
  if (started.error || !imageGenerationId) throw new Error(`The image did not start: ${started.text}`)
  const { data: row, error } = await service
    .from('ai_image_generations')
    .select('id, status, storage_path, publisher_id')
    .eq('id', imageGenerationId)
    .single()
  const image = row as { status: string; storage_path: string | null; publisher_id: string } | null
  if (error || !image) throw new Error(`Could not read image ${imageGenerationId}: ${error?.message ?? 'no row'}`)
  if (image.publisher_id !== ownerId) throw new Error(`Image ${imageGenerationId} is not the owner's. Stopping.`)
  if (image.status !== 'completed' || !image.storage_path) {
    throw new Error(`Image ${imageGenerationId} is ${image.status}, not finished. Run again later; it will not be paid twice.`)
  }
  const { data: blob, error: downloadError } = await service.storage.from(STORAGE_BUCKET).download(image.storage_path)
  if (downloadError || !blob) throw new Error(`Could not read image ${imageGenerationId}: ${downloadError?.message ?? 'empty'}`)
  const buffer = Buffer.from(await blob.arrayBuffer())
  const sha1 = createHash('sha1').update(buffer).digest('hex')
  const ext = image.storage_path.split('.').pop() || 'png'
  const storagePath = `${workspace.id}/${brandKitId}/${sha1}.${ext}`
  const { error: uploadError } = await service.storage
    .from(BRAND_KIT_BUCKET)
    .upload(storagePath, buffer, { contentType: blob.type || `image/${ext}`, upsert: true })
  if (uploadError) throw new Error(`Could not save the brand kit picture: ${uploadError.message}`)
  const persisted = await persistAsset(
    service,
    { brandKitId, clientWorkspaceId: workspace.id, ingestRunId: null, sourceUrl: '', kind: 'image', caption: productCaption(imageGenerationId) },
    { storagePath, sha1, sourceUrl: '' },
  )
  return { assetId: persisted.id, imageGenerationId }
}

/** The fixture's look: a style set of that name, holding the product picture, chosen as the style. */
async function ensureLook(service: SupabaseClient, workspace: Workspace, brandKitId: string, lookName: string, assetId: string) {
  const { data, error } = await service
    .from('brand_kit_reference_sets')
    .select('id')
    .eq('client_workspace_id', workspace.id)
    .eq('name', lookName)
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`Style set lookup failed: ${error.message}`)
  let setId = (data as { id: string } | null)?.id ?? null
  if (!setId) {
    const set = await createReferenceSet(service, {
      workspaceId: workspace.id, brandKitId, name: lookName, origin: 'upload', assetIds: [assetId],
    })
    setId = set.id
  }
  if ((await brandChosenSetId(service, workspace.id)) !== setId) {
    await selectReferenceSetAsStyle(service, workspace.id, setId)
  }
  return setId
}

async function main() {
  const url = assertStagingUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set.')
  if (makeImages && !apply) throw new Error('--images needs --apply.')
  const service = createClient(url, key, { auth: { persistSession: false } })
  const ownerId = await findOwner(service)
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} on staging, owner ${OWNER_EMAIL} (${ownerId})`)

  const fixtures = await Promise.all(WEEK45_TEST_BRANDS.map(async (spec) => ({
    spec,
    fixture: JSON.parse(await readFile(join(FIXTURE_DIR, spec.fixtureFile), 'utf8')) as TestBrandFixture,
  })))

  // The quote: one GPT image hold for each brand that has no product picture yet.
  let imagesToMake = 0
  for (const { spec } of fixtures) {
    const ws = await findWorkspace(service, spec.slug)
    const picture = ws?.brand_kit_id ? await findProductPicture(service, ws.brand_kit_id) : null
    if (!picture) imagesToMake += 1
  }
  const ceilingUsd = imagesToMake * GPT_IMAGE_HOLD_COST_USD[PRODUCT_IMAGE.quality]
  console.log(`Quote: ${imagesToMake} image(s), at most $${ceilingUsd.toFixed(2)} vendor cost held (settles to the real cost). Cap $${SPEND_CAP_USD.toFixed(2)}.`)
  if (makeImages && ceilingUsd > SPEND_CAP_USD) throw new Error('The quote is over the cap. Stopping before any image.')

  const report: Record<string, unknown>[] = []
  for (const { spec, fixture } of fixtures) {
    const { workspace, created } = await ensureWorkspace(service, ownerId, spec, fixture)
    if (!workspace) {
      console.log(`- ${spec.slug}: would create "${workspaceNameOf(fixture)}" with its brand kit and fonts`)
      continue
    }
    if (!apply) {
      console.log(`- ${spec.slug}: exists (${workspace.id}); --apply would refresh its brand kit`)
      continue
    }
    const brandKitId = await ensureBrandKit(service, workspace, fixture)
    const fonts = await ensureFonts(service, ownerId, workspace, brandKitId, fixture)
    let picture = await findProductPicture(service, brandKitId)
    if (!picture && makeImages) picture = await makeProductPicture(service, ownerId, workspace, brandKitId, spec)
    const lookSetId = picture && fixture.lookName
      ? await ensureLook(service, workspace, brandKitId, fixture.lookName, picture.assetId)
      : null
    const brand = await loadAdReviewBrand(service, workspace.id)
    report.push({
      slug: spec.slug,
      workspaceId: workspace.id,
      created,
      brandKitId,
      fonts,
      libraryImageId: picture?.imageGenerationId ?? null,
      brandKitAssetId: picture?.assetId ?? null,
      lookSetId,
      adReviewBrand: brand,
    })
  }
  if (report.length > 0) console.log(JSON.stringify(report, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
