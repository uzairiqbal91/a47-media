import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { CarouselEditor } from '@/components/carousel-editor/CarouselEditor'
import { resolveTemplates } from '@/lib/figma/template-resolver'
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

  // Resolve all template IDs (batch — user-owned + system fallback)
  const templateIds = Array.from(new Set(
    carouselCopy.slides.map(s => s.template_id).filter(Boolean)
  ))
  const templateMap = await resolveTemplates(serviceClient, templateIds, user.id)
  const templates: Record<string, import('@/lib/figma/types').FigmaCanvasTemplate> = Object.fromEntries(templateMap)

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
