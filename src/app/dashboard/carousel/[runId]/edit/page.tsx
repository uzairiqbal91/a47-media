import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { CarouselEditor } from '@/components/carousel-editor/CarouselEditor'
import { mapDbToTemplate } from '@/lib/figma/types'
import type { FigmaCanvasTemplate } from '@/lib/figma/types'
import type { DbFigmaTemplate, DbFigmaTemplateLayer } from '@/lib/figma/types'
import type { CarouselStructure, CarouselCopy } from '@/types/database'

interface PageProps {
  params: Promise<{ runId: string }>
}

export default async function CarouselEditPage({ params }: PageProps) {
  const { runId } = await params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Ownership check
  const { data: run } = await supabase
    .from('runs')
    .select('id')
    .eq('id', runId)
    .eq('publisher_id', user.id)
    .single()

  if (!run) {
    notFound()
  }

  // Fetch content_outputs
  const serviceClient = await createServiceClient()
  const { data: contentOutput } = await serviceClient
    .from('content_outputs')
    .select('id, carousel_copy, carousel_structure, generated_image_urls')
    .eq('run_id', runId)
    .eq('is_current', true)
    .single()

  if (!contentOutput?.carousel_copy || !contentOutput?.generated_image_urls) {
    notFound()
  }

  const carouselCopy = contentOutput.carousel_copy as CarouselCopy
  const carouselStructure = contentOutput.carousel_structure as CarouselStructure

  // Collect unique template IDs (slugs or UUIDs)
  const templateIds = Array.from(new Set(
    carouselCopy.slides.map(s => s.template_id).filter(Boolean)
  ))

  // Resolve each template_id to a FigmaCanvasTemplate from DB
  const templates: Record<string, FigmaCanvasTemplate> = {}

  for (const templateId of templateIds) {
    let tplRow: DbFigmaTemplate | null = null
    let layerRows: DbFigmaTemplateLayer[] = []
    let isSystemTemplate = false

    // Check if it's a UUID (36 chars with dashes)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(templateId)

    // 1. Try figma_templates by UUID (scoped to current user)
    if (isUuid) {
      const { data } = await serviceClient
        .from('figma_templates')
        .select('*')
        .eq('id', templateId)
        .eq('publisher_id', user.id)
        .single()
      tplRow = data as DbFigmaTemplate | null
    }

    // 2. Try figma_templates by slug (scoped to current user)
    if (!tplRow) {
      const { data } = await serviceClient
        .from('figma_templates')
        .select('*')
        .eq('template_slug', templateId)
        .eq('publisher_id', user.id)
        .single()
      tplRow = data as DbFigmaTemplate | null
    }

    // 3. Try system_templates by slug (A47 default templates)
    if (!tplRow) {
      const { data } = await serviceClient
        .from('system_templates')
        .select('*')
        .eq('template_slug', templateId)
        .single()
      if (data) {
        tplRow = { ...data, publisher_id: 'system' } as DbFigmaTemplate
        isSystemTemplate = true
      }
    }

    if (tplRow) {
      const layerTable = isSystemTemplate ? 'system_template_layers' : 'figma_template_layers'
      const { data: layers } = await serviceClient
        .from(layerTable)
        .select('*')
        .eq('template_id', tplRow.id)
        .order('layer_order')

      layerRows = (layers ?? []) as DbFigmaTemplateLayer[]
      templates[templateId] = mapDbToTemplate(tplRow, layerRows)
    }
  }

  return (
    <CarouselEditor
      runId={runId}
      contentOutputId={contentOutput.id}
      carouselStructure={carouselStructure}
      carouselCopy={carouselCopy}
      generatedImageUrls={contentOutput.generated_image_urls as string[]}
      templates={templates}
    />
  )
}
