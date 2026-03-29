import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { CarouselEditor } from '@/components/carousel-editor/CarouselEditor'
import { figmaLayersToTemplateLayers } from '@/lib/carousel/template-layers'
import type { TemplateLayerDef } from '@/lib/carousel/template-layers'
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

  // Fetch template limits
  const carouselCopy = contentOutput.carousel_copy as CarouselCopy
  const templateIds = Array.from(new Set(
    carouselCopy.slides.map(s => s.template_id)
  ))

  let templateLimits: Record<string, Record<string, { min_words: number; max_words: number; max_characters?: number }>> = {}

  if (templateIds.length > 0) {
    const { data: templates } = await serviceClient
      .from('user_templates')
      .select('id, text_limits')
      .in('id', templateIds)

    for (const t of templates || []) {
      if (!t.text_limits) continue
      templateLimits[t.id] = {}
      for (const [field, limit] of Object.entries(t.text_limits as Record<string, any>)) {
        templateLimits[t.id][field] = {
          min_words: limit.min ?? 0,
          max_words: limit.max ?? 999,
          max_characters: limit.max_characters ?? undefined,
        }
      }
    }
  }

  // For Figma template mode: fetch template layers from DB and convert to editor format
  const carouselStructure = contentOutput.carousel_structure as CarouselStructure
  const isFigmaMode = !!(carouselStructure as any)?.figma_template_mode
  let figmaTemplateLayers: Record<string, TemplateLayerDef[]> | undefined

  if (isFigmaMode) {
    figmaTemplateLayers = {}
    const figmaTemplateIds = Array.from(new Set(
      carouselCopy.slides.map(s => s.template_id).filter(Boolean)
    ))

    // Batch fetch all layers in one query (avoids N+1)
    const { data: allLayers } = await serviceClient
      .from('figma_template_layers')
      .select('*')
      .in('template_id', figmaTemplateIds)
      .order('layer_order')

    if (allLayers && allLayers.length > 0) {
      for (const tplId of figmaTemplateIds) {
        const layers = allLayers.filter(l => l.template_id === tplId)
        if (layers.length === 0) continue

        figmaTemplateLayers[tplId] = figmaLayersToTemplateLayers(layers)

        // Also build template limits from Figma layers if not already present
        if (!templateLimits[tplId]) {
          templateLimits[tplId] = {}
          for (const layer of layers) {
            if (layer.layer_type !== 'text' || !layer.requires_input) continue
            const fieldName = layer.input_name || layer.layer_key
            templateLimits[tplId][fieldName] = {
              min_words: layer.min_words || 1,
              max_words: layer.max_words || 100,
              ...(layer.max_characters ? { max_characters: layer.max_characters } : {}),
            }
          }
        }
      }
    }
  }

  return (
    <CarouselEditor
      runId={runId}
      contentOutputId={contentOutput.id}
      carouselStructure={carouselStructure}
      carouselCopy={carouselCopy}
      generatedImageUrls={contentOutput.generated_image_urls as string[]}
      templateLimits={templateLimits}
      figmaTemplateLayers={figmaTemplateLayers}
    />
  )
}
