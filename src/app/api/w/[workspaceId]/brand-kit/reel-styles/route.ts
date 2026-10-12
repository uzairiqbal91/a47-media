import { NextRequest, NextResponse, after } from 'next/server'
import { z } from 'zod'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { REEL_TEMPLATES } from '@/lib/clip-reel/brand-reel-layout'
import { loadReelTemplate } from '@/lib/clip-reel/reel-brand'
import { BUILT_IN_RECIPES, builtInRef, describeRecipe } from '@/lib/clip-reel/reel-style-recipe'
import { STYLE_EXAMPLES_MAX, STYLE_EXAMPLES_MIN, learnReelStyle, type StyleExample } from '@/lib/clip-reel/reel-style-learn'
import { BUILT_IN_NAMES, REEL_STYLES_MAX, listReelStyles } from '@/lib/clip-reel/reel-style-store'
import { verifyUploadedClip } from '@/lib/clip-reel/uploaded-clip'
import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1174 — a brand's reel styles.
 *
 *   GET   the built-in styles, the learned ones, and which is the default
 *   POST  { name, links?: string[], uploads?: string[] } — learn a new style from 2–6 example reels.
 *         Answers 202 at once; the learning (download + one video read per example, ~1 minute)
 *         runs after, and the row moves to `ready` (a sample to confirm) or `failed` (with why).
 *
 * The workspace's owner or staff; an external reviewer is refused. Learning costs a few cents per
 * example, recorded and paid by A47 (Brand Setup, not content), and rate limited.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

const LEARN_PER_HOUR = 6
/** Nothing outlives the 300 s function; well past that, a "learning" row died with it. */
const STALE_LEARNING_MS = 6 * 60_000

/** One key per post, whatever its spelling (host, query, /reel/ vs /p/). */
function exampleKey(url: string): string {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '')
    const path = u.pathname.replace(/\/reels?\//, '/p/').replace(/\/$/, '')
    return `${host}${path}`.toLowerCase()
  } catch {
    return url
  }
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  try {
    // A style whose learning died with its function (time or memory) would say "learning" forever:
    // after 10 minutes it is marked failed, so it can be deleted or tried again.
    await actor.client
      .from('brand_reel_styles')
      .update({ status: 'failed', error: 'Learning this style took too long. Delete it and try again, perhaps with fewer or shorter examples.', updated_at: new Date().toISOString() })
      .eq('client_workspace_id', workspaceId)
      .eq('status', 'learning')
      .is('kit', null)
      .lt('updated_at', new Date(Date.now() - STALE_LEARNING_MS).toISOString())
    const { data: workspace } = await actor.client.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).maybeSingle()
    const [styles, template] = await Promise.all([
      listReelStyles(actor.client, workspaceId),
      loadReelTemplate(actor.client, (workspace as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null),
    ])
    const learnedDefault = styles.find((s) => s.is_default)
    return NextResponse.json({
      builtIns: REEL_TEMPLATES.map((t) => ({ ref: builtInRef(t), name: BUILT_IN_NAMES[t], description: describeRecipe(BUILT_IN_RECIPES[t]) })),
      styles: styles.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        description: s.description,
        error: s.error,
        isDefault: s.is_default,
        examples: s.examples.length,
        examplesRead: s.examples.filter((e) => e.read).length,
        createdAt: s.created_at,
      })),
      defaultRef: learnedDefault ? learnedDefault.id : builtInRef(template),
    }, { headers: { 'cache-control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'The reel styles could not be read. Try again.' }, { status: 503 })
  }
}

const learnSchema = z.object({
  name: z.string().trim().min(1).max(60),
  links: z.array(z.string().trim().max(2000)).max(STYLE_EXAMPLES_MAX).default([]),
  uploads: z.array(z.string().trim().max(500)).max(STYLE_EXAMPLES_MAX).default([]),
}).strict()

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const denial = await forbidIfExternal(actor.client, user.id)
  if (denial) return denial

  const parsed = learnSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Name the style and add example reels.' }, { status: 400 })
  const links = parsed.data.links.filter(Boolean)
  const uploads = [...new Set(parsed.data.uploads.filter(Boolean))]
  const total = links.length + uploads.length
  if (total < STYLE_EXAMPLES_MIN) return NextResponse.json({ error: `Add at least ${STYLE_EXAMPLES_MIN} example reels (3 or more works best).` }, { status: 400 })
  if (total > STYLE_EXAMPLES_MAX) return NextResponse.json({ error: `Use at most ${STYLE_EXAMPLES_MAX} example reels.` }, { status: 400 })

  // Checked for free, before anything is paid for.
  const examples: StyleExample[] = []
  for (const link of links) {
    const target = classifyReelSourceUrl(link)
    if (!target.ok || !['instagram', 'tiktok', 'x'].includes(target.platform)) return NextResponse.json({ error: `"${link.slice(0, 80)}" is not a link to one Instagram, TikTok or X video.` }, { status: 400 })
    // The same reel twice is one example, never two that "agree".
    if (examples.some((e) => e.url && exampleKey(e.url) === exampleKey(target.url))) continue
    examples.push({ kind: 'link', url: target.url })
  }
  for (const upload of uploads) {
    const verified = await verifyUploadedClip(actor.client, workspaceId, upload)
    if (!verified.ok) return NextResponse.json({ error: verified.error }, { status: 400 })
    if (examples.some((e) => e.storage_path === verified.path)) continue
    examples.push({ kind: 'upload', storage_path: verified.path })
  }

  if (examples.length < STYLE_EXAMPLES_MIN) return NextResponse.json({ error: `Add at least ${STYLE_EXAMPLES_MIN} DIFFERENT example reels.` }, { status: 400 })
  const { count } = await actor.client.from('brand_reel_styles').select('id', { count: 'exact', head: true }).eq('client_workspace_id', workspaceId).is('kit', null)
  if ((count ?? 0) >= REEL_STYLES_MAX) return NextResponse.json({ error: `A brand can keep ${REEL_STYLES_MAX} reel styles. Delete one first.` }, { status: 400 })
  const limit = checkRateLimit(`reel-style-learn:${user.id}`, LEARN_PER_HOUR, 3_600_000)
  if (!limit.allowed) return NextResponse.json({ error: 'That is a lot of styles in one hour. Try again later.' }, { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } })

  const { data: row, error } = await actor.client
    .from('brand_reel_styles')
    .insert({ client_workspace_id: workspaceId, name: parsed.data.name, examples, created_by: user.id })
    .select('id')
    .single()
  if (error || !row) return NextResponse.json({ error: 'The style could not be saved. Try again.' }, { status: 503 })
  const styleId = (row as { id: string }).id
  after(async () => {
    await learnReelStyle(actor.client, styleId, user.id)
  })
  return NextResponse.json({ id: styleId, status: 'learning' }, { status: 202 })
}
