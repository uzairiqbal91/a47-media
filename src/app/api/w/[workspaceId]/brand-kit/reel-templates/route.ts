import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { STYLE_SET_TOPIC_TAGS } from '@/lib/brand/style-set-tags'
import { authoriseReelTemplates } from '@/lib/clip-reel/reel-template-access'
import { archiveReelTemplate, brandTemplateUse, listGalleryTemplates, useTemplateForBrand } from '@/lib/clip-reel/reel-template-store'

/**
 * ENG-1854 — the reel template gallery, for the A47 team.
 *
 *   GET   the ready-made templates and the team's own (made from a reel), each with what it looks
 *         like, what it suits, and which of this brand's styles already use it
 *   POST  { action: 'use', ref, tags, makeDefault }   the template becomes one of this brand's video
 *         styles, matched to stories by `tags`, and (asked) the default for new reels
 *         { action: 'archive', ref }                   a template made from a reel leaves the gallery
 *         (brands that use it keep their copy)
 *
 * Previews: GET ./preview?ref=…
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authoriseReelTemplates((await params).workspaceId)
  if (!access.ok) return access.response
  try {
    const [templates, used] = await Promise.all([listGalleryTemplates(access.client), brandTemplateUse(access.client, access.workspaceId)])
    return NextResponse.json({
      templates: templates.map(({ kit, ...t }) => ({
        ...t,
        screens: Object.keys(kit.pages).filter((k) => k !== 'reel_wide'),
        wideFit: kit.wideFit ?? null,
        usedBy: used[t.ref] ?? [],
      })),
      tags: STYLE_SET_TOPIC_TAGS,
    })
  } catch {
    return NextResponse.json({ error: 'The templates could not be loaded. Try again.' }, { status: 503 })
  }
}

const postSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('use'), ref: z.string().max(80), tags: z.array(z.string().max(40)).max(8).default([]), makeDefault: z.boolean().default(false), name: z.string().max(60).optional() }),
  z.object({ action: z.literal('archive'), ref: z.string().max(80) }),
])

export async function POST(req: NextRequest, { params }: Params) {
  const access = await authoriseReelTemplates((await params).workspaceId)
  if (!access.ok) return access.response
  const parsed = postSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'That request could not be read.' }, { status: 400 })
  if (parsed.data.action === 'archive') {
    return (await archiveReelTemplate(access.client, parsed.data.ref))
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'Only a template made from a reel can be removed.' }, { status: 404 })
  }
  const used = await useTemplateForBrand(access.client, access.workspaceId, parsed.data)
  return used.ok ? NextResponse.json({ styleId: used.styleId }, { status: 201 }) : NextResponse.json({ error: used.error }, { status: used.status })
}
