'use client'

import { useState, useEffect } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/LegacyButton'
import { CanvasPreview } from '@/components/figma/CanvasPreview'
import { DynamicForm } from '@/components/figma/DynamicForm'
import { RenderPreview } from '@/components/figma/RenderPreview'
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
        <svg className="animate-spin h-8 w-8 text-brand" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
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
          className="text-sm text-neutral-500 hover:text-brand transition-colors mb-2 inline-flex items-center gap-1"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Back to Editor
        </Link>
        <h1 className="text-2xl font-bold text-neutral-900 mt-1">Render: {template.name}</h1>
        <p className="text-neutral-500 text-sm mt-1">
          Fill in the template fields and generate your graphic.
        </p>
      </div>

      {/* Error banner */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-6 flex items-center gap-3">
          <svg className="w-5 h-5 text-red-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <p className="text-sm text-red-700">{error}</p>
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

        <div className="bg-white rounded-xl border border-neutral-200 p-6 flex flex-col">
          {hasInputs ? (
            <>
              <DynamicForm
                layers={template.layers}
                values={values}
                onChange={(layerId, value) => {
                  setValues(prev => ({ ...prev, [layerId]: value }))
                }}
              />

              <div className="mt-6 pt-4 border-t border-neutral-200">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={handleRender}
                  disabled={isRendering || !allFilled}
                  fullWidth
                  leftIcon={
                    isRendering ? (
                      <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                    )
                  }
                >
                  {isRendering ? 'Generating...' : 'Generate Image'}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-12">
              <svg className="w-12 h-12 text-neutral-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-neutral-600 font-medium mb-1">No input fields</p>
              <p className="text-sm text-neutral-500">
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
