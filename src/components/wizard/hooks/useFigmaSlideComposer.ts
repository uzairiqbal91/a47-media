/**
 * Hook that composes Figma template slides after source images arrive.
 *
 * Flow:
 * 1. render-figma-slides generates raw editorial photos (source images)
 * 2. Polling picks them up → imagePollingState = 'ready'
 * 3. This hook detects Figma mode + ready → starts composing
 * 4. For each slide: fetches template data → renders via Konva → exports PNG
 * 5. Immediately shows composed data URLs → then uploads to Supabase in background
 * 6. Result: FinalContentDisplay shows fully composed slides
 */

import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { mapDbToTemplate } from '@/lib/figma/types'
import type { DbFigmaTemplate, DbFigmaTemplateLayer } from '@/lib/figma/types'

interface UseFigmaSlideComposerOptions {
  runId: string | null | undefined
  carouselCopy: Record<string, any> | null | undefined
  sourceImageUrls: string[] | null
  imagePollingState: 'idle' | 'polling' | 'ready' | 'timeout'
  /** Called when composition completes with final composed URLs */
  onComposed: (composedUrls: string[]) => void
}

export function useFigmaSlideComposer({
  runId,
  carouselCopy,
  sourceImageUrls,
  imagePollingState,
  onComposed,
}: UseFigmaSlideComposerOptions) {
  const [composerState, setComposerState] = useState<'idle' | 'composing' | 'done' | 'error'>('idle')
  const [composerProgress, setComposerProgress] = useState('')
  const composingRef = useRef(false)
  const onComposedRef = useRef(onComposed)
  onComposedRef.current = onComposed

  const isFigmaMode = !!carouselCopy?.figma_template_mode
  const slidesRef = useRef<Array<{
    position: number
    template_id: string
    content?: Record<string, string>
    image_url?: string
  }>>([])

  // Update slides ref without triggering effect re-runs
  if (carouselCopy?.slides) {
    slidesRef.current = carouselCopy.slides
  }

  const reset = useCallback(() => {
    setComposerState('idle')
    setComposerProgress('')
    composingRef.current = false
  }, [])

  useEffect(() => {
    if (!isFigmaMode) return
    if (imagePollingState !== 'ready') return
    if (!sourceImageUrls || sourceImageUrls.length === 0) return
    if (composingRef.current) return
    if (composerState === 'done' || composerState === 'error') return

    const slides = slidesRef.current
    if (!slides || slides.length === 0) {
      console.warn('[FigmaComposer] No slides in carouselCopy')
      return
    }

    composingRef.current = true
    console.log('[FigmaComposer] Starting composition...', {
      slideCount: slides.length,
      sourceImageCount: sourceImageUrls.length,
      templateIds: slides.map(s => s.template_id),
    })

    composeAllSlides()

    async function composeAllSlides() {
      setComposerState('composing')
      setComposerProgress(`Composing slide 1 of ${slides.length}...`)

      try {
        // Dynamic import to keep Konva out of server bundle
        console.log('[FigmaComposer] Loading Konva compose-slide module...')
        const { composeSlideImage } = await import('@/lib/figma/compose-slide')
        console.log('[FigmaComposer] Konva module loaded OK')

        const supabase = createClient()

        // 1. Collect unique template IDs
        const templateIds = Array.from(new Set(
          slides.map(s => s.template_id).filter(Boolean)
        ))

        if (templateIds.length === 0) {
          console.error('[FigmaComposer] No template IDs found in carousel slides')
          setComposerState('error')
          return
        }

        console.log(`[FigmaComposer] Fetching ${templateIds.length} templates: ${templateIds.join(', ')}`)

        // 2. Fetch templates + layers from DB
        const { data: templateRows, error: tErr } = await supabase
          .from('figma_templates')
          .select('*')
          .in('id', templateIds)

        if (tErr || !templateRows) {
          console.error('[FigmaComposer] Template fetch failed:', tErr?.message)
          setComposerState('error')
          return
        }

        const { data: layerRows, error: lErr } = await supabase
          .from('figma_template_layers')
          .select('*')
          .in('template_id', templateIds)
          .order('layer_order', { ascending: true })

        if (lErr || !layerRows) {
          console.error('[FigmaComposer] Layer fetch failed:', lErr?.message)
          setComposerState('error')
          return
        }

        console.log(`[FigmaComposer] Loaded ${templateRows.length} templates, ${layerRows.length} layers`)

        if (templateRows.length === 0) {
          console.error('[FigmaComposer] No templates found in DB for IDs:', templateIds)
          setComposerState('error')
          return
        }

        // 3. Build template map
        const templateMap = new Map<string, ReturnType<typeof mapDbToTemplate>>()
        for (const t of templateRows as DbFigmaTemplate[]) {
          const tLayers = (layerRows as DbFigmaTemplateLayer[]).filter(l => l.template_id === t.id)
          const mapped = mapDbToTemplate(t, tLayers)
          templateMap.set(t.id, mapped)
          console.log(`[FigmaComposer] Template "${mapped.name}" (${t.id}): ${mapped.width}x${mapped.height}, ${mapped.layers.length} layers`)
        }

        // 4. Compose each slide sequentially (avoids memory pressure)
        const composedDataUrls: string[] = []

        for (let i = 0; i < slides.length; i++) {
          const slide = slides[i]
          setComposerProgress(`Composing slide ${i + 1} of ${slides.length}...`)

          const mapped = templateMap.get(slide.template_id)
          if (!mapped) {
            console.warn(`[FigmaComposer] Template ${slide.template_id} not found in map, falling back to source image`)
            composedDataUrls.push(sourceImageUrls![i] || '')
            continue
          }

          // Build values: map layer.inputName → content value, keyed by layer.id
          const values: Record<string, string> = {}
          const slideContent = slide.content || {}

          for (const layer of mapped.layers) {
            if (layer.type === 'text' && layer.requiresInput && layer.inputName) {
              const value = slideContent[layer.inputName]
              if (value) values[layer.id] = value
            }
            if (layer.type === 'image' && layer.requiresInput) {
              // Use the source image generated by render-figma-slides
              const sourceUrl = sourceImageUrls![i] || slideContent.image_url || ''
              if (sourceUrl) values[layer.id] = sourceUrl
            }
          }

          console.log(`[FigmaComposer] Slide ${i + 1}: template="${mapped.name}", values=${JSON.stringify(Object.keys(values))}, sourceImage=${sourceImageUrls![i] ? 'yes' : 'no'}`)

          try {
            const dataUrl = await composeSlideImage({
              width: mapped.width,
              height: mapped.height,
              layers: mapped.layers,
              values,
              background: mapped.background,
            })

            console.log(`[FigmaComposer] Slide ${i + 1} composed OK (${Math.round(dataUrl.length / 1024)}KB)`)
            composedDataUrls.push(dataUrl)
          } catch (err) {
            console.error(`[FigmaComposer] Slide ${i + 1} composition failed:`, err)
            composedDataUrls.push(sourceImageUrls![i] || '')
          }
        }

        // 5. Immediately show composed slides (data URLs work as img src)
        const successCount = composedDataUrls.filter(u => u.startsWith('data:')).length
        console.log(`[FigmaComposer] Composition done: ${successCount}/${slides.length} slides composed`)

        onComposedRef.current(composedDataUrls)
        setComposerState('done')
        setComposerProgress('')

        // 6. Upload to Supabase in background (non-blocking)
        uploadComposedImages(composedDataUrls, supabase).catch(err => {
          console.error('[FigmaComposer] Background upload error:', err)
        })

      } catch (err) {
        console.error('[FigmaComposer] Fatal error:', err)
        setComposerState('error')
        setComposerProgress('')
      } finally {
        composingRef.current = false
      }
    }

    async function uploadComposedImages(dataUrls: string[], supabase: ReturnType<typeof createClient>) {
      const uploadedUrls: string[] = []

      for (let i = 0; i < dataUrls.length; i++) {
        const dataUrl = dataUrls[i]
        if (!dataUrl.startsWith('data:')) {
          uploadedUrls.push(dataUrl)
          continue
        }

        try {
          const base64Data = dataUrl.split(',')[1]
          const binaryStr = atob(base64Data)
          const bytes = new Uint8Array(binaryStr.length)
          for (let j = 0; j < binaryStr.length; j++) {
            bytes[j] = binaryStr.charCodeAt(j)
          }

          const storagePath = `Graphic/${runId}/slide-${i + 1}-composed.png`

          const { error: uploadError } = await supabase.storage
            .from('A47')
            .upload(storagePath, bytes, {
              contentType: 'image/png',
              upsert: true,
            })

          if (uploadError) {
            console.warn(`[FigmaComposer] Upload slide ${i + 1} failed:`, uploadError.message)
            uploadedUrls.push(dataUrl) // keep data URL
            continue
          }

          const { data: publicUrlData } = supabase.storage
            .from('A47')
            .getPublicUrl(storagePath)

          uploadedUrls.push(publicUrlData.publicUrl)
          console.log(`[FigmaComposer] Uploaded slide ${i + 1}: ${publicUrlData.publicUrl.slice(-60)}`)
        } catch (err) {
          console.warn(`[FigmaComposer] Upload slide ${i + 1} error:`, err)
          uploadedUrls.push(dataUrl)
        }
      }

      // Update DB with permanent URLs
      const { error: updateError } = await supabase
        .from('content_outputs')
        .update({ generated_image_urls: uploadedUrls })
        .eq('run_id', runId!)
        .eq('is_current', true)

      if (updateError) {
        console.error('[FigmaComposer] DB update error:', updateError.message)
      } else {
        console.log('[FigmaComposer] DB updated with permanent URLs')
        // Update display with permanent URLs (replaces data URLs)
        onComposedRef.current(uploadedUrls)
      }
    }
  }, [isFigmaMode, imagePollingState, sourceImageUrls, runId, composerState])

  return {
    composerState,
    composerProgress,
    isFigmaComposing: composerState === 'composing',
    resetComposer: reset,
  }
}
