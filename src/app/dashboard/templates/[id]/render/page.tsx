'use client'

import { useState, useEffect } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CanvasPreview } from '@/components/figma/CanvasPreview'
import { DynamicForm } from '@/components/figma/DynamicForm'
import { RenderPreview } from '@/components/figma/RenderPreview'
import { ArrowLeft, ImageIcon, Loader2, AlertCircle, Info } from 'lucide-react'
import { getTemplate, renderTemplate } from '@/lib/figma/api'
import { decodeAutomationConfig, applyAutomationConfig } from '@/lib/figma/template-storage'
import type { FigmaCanvasTemplate } from '@/lib/figma/types'
import Link from 'next/link'

export default function TemplateRenderPage() {
  const params = useParams()
  const searchParams = useSearchParams()
  const id = params.id as string

  const [template, setTemplate] = useState<FigmaCanvasTemplate | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [isRendering, setIsRendering] = useState(false)
  const [renderedUrl, setRenderedUrl] = useState<string | null>(null)
  const [showPreview, setShowPreview] = useState(false)
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)

  useEffect(() => {
    loadTemplate()
  }, [id])

  const loadTemplate = async () => {
    setIsLoading(true)
    setError(null)
    try {
      let data = await getTemplate(id)

      // Apply URL automation config if present
      const configParam = searchParams.get('c')
      if (configParam) {
        const config = decodeAutomationConfig(configParam)
        if (config) {
          data = applyAutomationConfig(data, config)
        }
      }

      setTemplate(data)
    } catch (err: any) {
      setError(err.message || 'Failed to load template')
    } finally {
      setIsLoading(false)
    }
  }

  const handleRender = async () => {
    if (!template) return
    setIsRendering(true)
    setError(null)

    try {
      // Build inputs from form values, keyed by inputName
      const inputs: Record<string, string> = {}
      for (const layer of template.layers) {
        if (layer.requiresInput && values[layer.id]) {
          inputs[layer.inputName || layer.id] = values[layer.id]
        }
      }

      const result = await renderTemplate(id, inputs)
      setRenderedUrl(result.image_url)
      setShowPreview(true)
    } catch (err: any) {
      setError(err.message || 'Failed to render template')
    } finally {
      setIsRendering(false)
    }
  }

  const handleRenderAgain = () => {
    setShowPreview(false)
    setRenderedUrl(null)
  }

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  if (error && !template) {
    return (
      <div className="p-8">
        <div className="bg-red-50 border border-red-200 rounded-xl p-6">
          <p className="font-semibold text-red-900 mb-1">Failed to load template</p>
          <p className="text-sm text-red-700">{error}</p>
          <Button variant="outline" size="sm" onClick={loadTemplate} className="mt-3">
            Try Again
          </Button>
        </div>
      </div>
    )
  }

  if (!template) return null

  const inputLayers = template.layers.filter(l => l.requiresInput)
  const hasInputs = inputLayers.length > 0
  const allFilled = inputLayers.every(l => values[l.id]?.trim())

  return (
    <div className="p-8">
      {/* Header */}
      <div className="mb-6">
        <Link
          href={`/dashboard/templates/${id}`}
          className="text-sm text-muted-foreground hover:text-primary transition-colors mb-2 inline-flex items-center gap-1"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Editor
        </Link>
        <h1 className="text-2xl font-display font-bold text-foreground mt-1">Render: {template.name}</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Fill in the template fields and generate your graphic.
        </p>
      </div>

      {/* Error banner */}
      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4 mb-6 flex items-center gap-3">
          <AlertCircle className="w-5 h-5 text-destructive shrink-0" />
          <p className="text-sm text-muted-foreground">{error}</p>
        </div>
      )}

      {/* Two-panel layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-6">
        <CanvasPreview
          width={template.width}
          height={template.height}
          layers={template.layers}
          selectedLayerId={selectedLayerId}
          onSelectLayer={setSelectedLayerId}
          background={template.background}
        />

        <div className="rounded-lg border bg-card p-6 flex flex-col">
          {hasInputs ? (
            <>
              <DynamicForm
                layers={template.layers}
                values={values}
                onChange={(layerId, value) => {
                  setValues(prev => ({ ...prev, [layerId]: value }))
                }}
              />

              <div className="mt-6 pt-4 border-t">
                <Button
                  onClick={handleRender}
                  disabled={isRendering || !allFilled}
                  className="w-full gap-2"
                >
                  {isRendering ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ImageIcon className="w-4 h-4" />
                  )}
                  {isRendering ? 'Generating...' : 'Generate Image'}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-12">
              <Info className="w-12 h-12 text-muted-foreground/40 mb-4" />
              <p className="text-foreground font-medium mb-1">No input fields</p>
              <p className="text-sm text-muted-foreground">
                This template has no automated layers. Go to the editor to mark layers as automated.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Render preview modal */}
      <RenderPreview
        isOpen={showPreview}
        onClose={() => setShowPreview(false)}
        imageUrl={renderedUrl}
        onRenderAgain={handleRenderAgain}
      />
    </div>
  )
}
