'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CanvasPreview } from '@/components/figma/CanvasPreview'
import { LayerList } from '@/components/figma/LayerList'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ArrowLeft, ImageIcon, Trash2, Loader2, AlertCircle } from 'lucide-react'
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
  loadFlattenMetadata,
  clearFlattenMetadata,
  applyFlattenMetadata,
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
    // Reset all state immediately when template ID changes — prevents stale data
    setTemplate(null)
    setSelectedLayerId(null)
    setError(null)
    setIsLoading(true)
    loadTemplate()
  }, [id])

  const loadTemplate = async () => {
    setIsLoading(true)
    setError(null)
    try {
      let data = await getTemplate(id)

      // Apply flatten metadata (fill colors, border radii from nested Figma frames)
      const flattenMeta = loadFlattenMetadata(id)
      if (flattenMeta) {
        data = applyFlattenMetadata(data, flattenMeta)
        clearFlattenMetadata(id)
        // Auto-save the applied metadata so it persists after reload
        saveTemplateOverrides(id, { layers: data.layers, name: data.name })
      }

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

  return (
    <ErrorBoundary context="TemplateEditPage">
      <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <Link
            href="/dashboard/templates"
            className="text-sm text-muted-foreground hover:text-primary transition-colors mb-2 inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Templates
          </Link>
          <h1 className="text-2xl font-display font-bold text-foreground mt-1">{template.name}</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {template.width} × {template.height}px · {template.layers.length} layers
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href={`/dashboard/templates/${id}/render`}>
            <Button size="sm" className="gap-2">
              <ImageIcon className="w-4 h-4" />
              Render
            </Button>
          </Link>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowDeleteConfirm(true)}
          >
            <Trash2 className="w-4 h-4 text-destructive" />
          </Button>
        </div>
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
          onUpdateLayer={handleUpdateLayer}
          previewUrl={template.previewUrl}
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
          <div className="rounded-lg border bg-card p-6 max-w-md w-full mx-4 shadow-xl">
            <h3 className="text-lg font-display font-bold text-foreground mb-2">Delete Template?</h3>
            <p className="text-muted-foreground text-sm mb-6">
              This action cannot be undone. The template will be permanently removed.
            </p>
            <div className="flex gap-3">
              <Button variant="outline" size="sm" onClick={() => setShowDeleteConfirm(false)} className="flex-1">
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDelete}
                className="flex-1"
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
