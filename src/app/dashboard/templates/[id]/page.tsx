'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { Button } from '@/components/ui/LegacyButton'
import { CanvasPreview } from '@/components/figma/CanvasPreview'
import { LayerList } from '@/components/figma/LayerList'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import {
  getTemplate,
  updateTemplate,
  deleteTemplate as deleteTemplateApi,
  mapTemplateToBackend,
} from '@/lib/figma/api'
import {
  saveTemplateOverrides,
  loadTemplateOverrides,
  mergeTemplateWithOverrides,
  clearTemplateOverrides,
} from '@/lib/figma/template-storage'
import type { FigmaCanvasTemplate, Layer } from '@/lib/figma/types'
import Link from 'next/link'

export default function TemplateEditPage() {
  const router = useRouter()
  const params = useParams()
  const id = params.id as string

  const [template, setTemplate] = useState<FigmaCanvasTemplate | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

  useEffect(() => {
    loadTemplate()
  }, [id])

  const loadTemplate = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const data = await getTemplate(id)

      // Check for localStorage overrides
      const overrides = loadTemplateOverrides(id)
      if (overrides) {
        setTemplate(mergeTemplateWithOverrides(data, overrides))
      } else {
        setTemplate(data)
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load template')
    } finally {
      setIsLoading(false)
    }
  }

  const handleUpdateLayer = useCallback((layerId: string, updates: Partial<Layer>) => {
    setTemplate(prev => {
      if (!prev) return prev
      const updated = {
        ...prev,
        layers: prev.layers.map(l => l.id === layerId ? { ...l, ...updates } : l),
      }
      // Save to localStorage
      saveTemplateOverrides(prev.id, { layers: updated.layers, name: updated.name })
      return updated
    })
  }, [])

  const handleReorderLayers = useCallback((layers: Layer[]) => {
    setTemplate(prev => {
      if (!prev) return prev
      const updated = { ...prev, layers }
      saveTemplateOverrides(prev.id, { layers: updated.layers, name: updated.name })
      return updated
    })
  }, [])

  const handleSave = async () => {
    if (!template) return
    setIsSaving(true)
    try {
      const backendData = mapTemplateToBackend(template)
      await updateTemplate(id, backendData)
      clearTemplateOverrides(id)
    } catch (err: any) {
      setError(err.message || 'Failed to save template')
    } finally {
      setIsSaving(false)
    }
  }

  const handleDelete = async () => {
    try {
      await deleteTemplateApi(id)
      clearTemplateOverrides(id)
      router.push('/dashboard/templates')
    } catch (err: any) {
      setError(err.message || 'Failed to delete template')
    }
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

  return (
    <ErrorBoundary context="TemplateEditPage">
      <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <Link
            href="/dashboard/templates"
            className="text-sm text-neutral-500 hover:text-brand transition-colors mb-2 inline-flex items-center gap-1"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Back to Templates
          </Link>
          <h1 className="text-2xl font-bold text-neutral-900 mt-1">{template.name}</h1>
          <p className="text-neutral-500 text-sm mt-1">
            {template.width} × {template.height}px · {template.layers.length} layers
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href={`/dashboard/templates/${id}/render`}>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
              }
            >
              Render
            </Button>
          </Link>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowDeleteConfirm(true)}
          >
            <svg className="w-4 h-4 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </Button>
        </div>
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
          onUpdateLayer={handleUpdateLayer}
          background={template.background}
        />
        <LayerList
          layers={template.layers}
          selectedLayerId={selectedLayerId}
          onSelectLayer={setSelectedLayerId}
          onUpdateLayer={handleUpdateLayer}
          onReorderLayers={handleReorderLayers}
          onSave={handleSave}
          isSaving={isSaving}
        />
      </div>

      {/* Delete Confirmation */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full mx-4 shadow-xl">
            <h3 className="text-lg font-bold text-neutral-900 mb-2">Delete Template?</h3>
            <p className="text-neutral-600 text-sm mb-6">
              This action cannot be undone. The template will be permanently removed.
            </p>
            <div className="flex gap-3">
              <Button variant="outline" size="sm" onClick={() => setShowDeleteConfirm(false)} fullWidth>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleDelete}
                fullWidth
                className="!bg-red-600 hover:!bg-red-700"
              >
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}
      </div>
    </ErrorBoundary>
  )
}
