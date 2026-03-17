'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { EditorToolbar } from '@/components/figma/EditorToolbar'
import { EditorViewport } from '@/components/figma/EditorViewport'
import { LayerList } from '@/components/figma/LayerList'
import { LayerProperties } from '@/components/figma/LayerProperties'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Loader2, AlertCircle } from 'lucide-react'
import { useEditorHistory } from '@/hooks/useEditorHistory'
import { useEditorKeyboard } from '@/hooks/useEditorKeyboard'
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
import type { FigmaCanvasTemplate } from '@/lib/figma/types'

/** Derive initial format labels from the template's native aspect ratio */
function getNativeFormatLabel(w: number, h: number): string {
  const ratio = w / h
  if (Math.abs(ratio - 9 / 16) < 0.02) return '9x16'
  if (Math.abs(ratio - 1) < 0.02) return '1x1'
  if (Math.abs(ratio - 4 / 5) < 0.02) return '4x5'
  if (Math.abs(ratio - 16 / 9) < 0.02) return '16x9'
  return '9x16' // default
}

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

  // Panel visibility
  const [showLayers, setShowLayers] = useState(false)
  const [showProperties, setShowProperties] = useState(false)

  // Active format previews (multiple can be selected)
  const [activeFormats, setActiveFormats] = useState<string[]>(['9x16', '1x1'])

  const containerRef = useRef<HTMLDivElement>(null)

  const templateName = template?.name || ''

  // Editor history (undo/redo)
  const {
    layers,
    updateLayer,
    reorderLayers,
    setLayers,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useEditorHistory(id, templateName)

  // Save handler
  const handleSave = useCallback(async () => {
    if (!template || layers.length === 0) return
    setIsSaving(true)
    try {
      const updated = { ...template, layers }
      const backendData = mapTemplateToBackend(updated)
      await updateTemplate(id, backendData)
      clearTemplateOverrides(id)
    } catch (err: any) {
      setError(err.message || 'Failed to save template')
    } finally {
      setIsSaving(false)
    }
  }, [template, layers, id])

  // Auto-show properties panel when a layer is selected
  const handleSelectLayer = useCallback((id: string | null) => {
    setSelectedLayerId(id)
    if (id) setShowProperties(true)
  }, [])

  // Dummy zoom for keyboard hook (viewport handles its own scaling now)
  const noop = useCallback(() => {}, [])

  // Keyboard shortcuts
  useEditorKeyboard({
    undo,
    redo,
    save: handleSave,
    zoomIn: noop,
    zoomOut: noop,
    selectedLayerId,
    onSelectLayer: handleSelectLayer,
    updateLayer,
    layers,
  })

  useEffect(() => {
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

      const flattenMeta = loadFlattenMetadata(id)
      if (flattenMeta) {
        data = applyFlattenMetadata(data, flattenMeta)
        clearFlattenMetadata(id)
        saveTemplateOverrides(id, { layers: data.layers, name: data.name })
      }

      const overrides = loadTemplateOverrides(id)
      if (overrides) {
        data = mergeTemplateWithOverrides(data, overrides)
      }

      setTemplate(data)
      setLayers(data.layers)

      // Set initial formats based on native aspect ratio
      const native = getNativeFormatLabel(data.width, data.height)
      // Always include native + 1x1 if native isn't 1x1, like the Animm reference
      if (native === '1x1') {
        setActiveFormats(['9x16', '1x1'])
      } else {
        setActiveFormats([native, '1x1'])
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load template')
    } finally {
      setIsLoading(false)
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

  const handleToggleFormat = useCallback((label: string) => {
    setActiveFormats(prev => {
      if (prev.includes(label)) {
        // Don't allow deselecting the last format
        if (prev.length <= 1) return prev
        return prev.filter(f => f !== label)
      }
      return [...prev, label]
    })
  }, [])

  const selectedLayer = useMemo(
    () => layers.find(l => l.id === selectedLayerId) || null,
    [layers, selectedLayerId]
  )

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  if (error && !template) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <div className="bg-card border rounded-xl p-6 max-w-md w-full">
          <p className="font-semibold text-foreground mb-1">Failed to load template</p>
          <p className="text-sm text-muted-foreground">{error}</p>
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
      {/* Break out of parent <main> padding */}
      <div
        ref={containerRef}
        className="-mx-4 lg:-mx-8 -mt-8 -mb-8 flex flex-col overflow-hidden"
        style={{ height: 'calc(100vh - var(--header-h, 0px))' }}
      >
        <MeasureHeaderHeight />

        {/* Top toolbar */}
        <EditorToolbar
          templateId={id}
          templateName={template.name}
          width={template.width}
          height={template.height}
          canUndo={canUndo}
          canRedo={canRedo}
          isSaving={isSaving}
          showLayers={showLayers}
          showProperties={showProperties}
          activeFormats={activeFormats}
          onUndo={undo}
          onRedo={redo}
          onSave={handleSave}
          onDelete={() => setShowDeleteConfirm(true)}
          onToggleLayers={() => setShowLayers(v => !v)}
          onToggleProperties={() => setShowProperties(v => !v)}
          onToggleFormat={handleToggleFormat}
        />

        {/* Error banner */}
        {error && (
          <div className="px-3 py-2 border-b border-destructive/20 bg-destructive/5 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-destructive shrink-0" />
            <p className="text-xs text-muted-foreground flex-1">{error}</p>
            <button onClick={() => setError(null)} className="text-xs text-muted-foreground hover:text-foreground">
              Dismiss
            </button>
          </div>
        )}

        {/* Main editor area — canvas always gets full width */}
        <div className="flex-1 flex overflow-hidden relative">
          {/* Canvas viewport — always full size */}
          <EditorViewport
            width={template.width}
            height={template.height}
            layers={layers}
            selectedLayerId={selectedLayerId}
            onSelectLayer={handleSelectLayer}
            onUpdateLayer={updateLayer}
            background={template.background}
            activeFormats={activeFormats}
          />

          {/* Left: Layers panel — always overlay so canvas stays full */}
          {showLayers && (
            <div className="absolute left-0 top-0 bottom-0 z-20 shadow-xl">
              <LayerList
                layers={layers}
                selectedLayerId={selectedLayerId}
                onSelectLayer={handleSelectLayer}
                onUpdateLayer={updateLayer}
                onReorderLayers={reorderLayers}
                onClose={() => setShowLayers(false)}
              />
            </div>
          )}

          {/* Right: Properties panel — always overlay so canvas stays full */}
          {showProperties && (
            <div className="absolute right-0 top-0 bottom-0 z-20 shadow-xl">
              <LayerProperties
                layer={selectedLayer}
                onUpdate={updateLayer}
                onClose={() => setShowProperties(false)}
              />
            </div>
          )}
        </div>

        {/* Delete Confirmation Modal */}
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
                <Button variant="destructive" size="sm" onClick={handleDelete} className="flex-1">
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

/** Measures the dashboard header height and sets a CSS variable */
function MeasureHeaderHeight() {
  useEffect(() => {
    const header = document.querySelector('header')
    if (!header) return
    const update = () => {
      document.documentElement.style.setProperty('--header-h', `${header.getBoundingClientRect().height}px`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(header)
    return () => observer.disconnect()
  }, [])
  return null
}
