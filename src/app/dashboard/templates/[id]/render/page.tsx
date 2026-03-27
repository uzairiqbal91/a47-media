'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { DynamicForm } from '@/components/figma/DynamicForm'
import { KonvaTemplateRenderer, type KonvaTemplateRendererHandle } from '@/components/figma/KonvaTemplateRenderer'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import { ArrowLeft, Download, Loader2, AlertCircle, Info, ChevronDown, Monitor } from 'lucide-react'
import { getTemplate } from '@/lib/figma/api'
import { decodeAutomationConfig, applyAutomationConfig, loadTemplateOverrides, mergeTemplateWithOverrides } from '@/lib/figma/template-storage'
import type { FigmaCanvasTemplate } from '@/lib/figma/types'
import Link from 'next/link'

// --- Format Presets ---

interface FormatPreset {
  id: string
  label: string
  description: string
  width: number
  height: number
}

function getFormatPresets(nativeW: number, nativeH: number): FormatPreset[] {
  return [
    // Original
    { id: 'original', label: 'Original', description: `${nativeW}x${nativeH} — Template size`, width: nativeW, height: nativeH },
    // Square
    { id: 'ig-post', label: 'Instagram Post', description: '1080x1080 — Square 1:1', width: 1080, height: 1080 },
    // Vertical
    { id: 'ig-portrait', label: 'Instagram Portrait', description: '1080x1350 — 4:5 ratio', width: 1080, height: 1350 },
    { id: 'ig-story', label: 'Story / Reels / TikTok', description: '1080x1920 — 9:16 vertical', width: 1080, height: 1920 },
    { id: 'pinterest', label: 'Pinterest Pin', description: '1000x1500 — 2:3 vertical', width: 1000, height: 1500 },
    // Landscape
    { id: 'fb-post', label: 'Facebook Post', description: '1200x630 — Landscape', width: 1200, height: 630 },
    { id: 'x-post', label: 'X (Twitter) Post', description: '1600x900 — 16:9 ratio', width: 1600, height: 900 },
    { id: 'linkedin', label: 'LinkedIn Post', description: '1200x627 — Landscape', width: 1200, height: 627 },
    { id: 'yt-thumb', label: 'YouTube Thumbnail', description: '1280x720 — 16:9 HD', width: 1280, height: 720 },
  ]
}

// --- Page ---

export default function TemplateRenderPage() {
  const params = useParams()
  const searchParams = useSearchParams()
  const id = params.id as string

  const [template, setTemplate] = useState<FigmaCanvasTemplate | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [isDownloading, setIsDownloading] = useState(false)
  const [selectedFormatId, setSelectedFormatId] = useState('original')

  const rendererRef = useRef<KonvaTemplateRendererHandle>(null)
  const previewContainerRef = useRef<HTMLDivElement>(null)
  const [containerSize, setContainerSize] = useState({ w: 600, h: 700 })

  // Format presets
  const formats = useMemo(
    () => template ? getFormatPresets(template.width, template.height) : [],
    [template],
  )
  const selectedFormat = formats.find(f => f.id === selectedFormatId) || formats[0]

  // Track container size for responsive Konva canvas
  useEffect(() => {
    const el = previewContainerRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setContainerSize({ w: rect.width, h: rect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    loadTemplate()
  }, [id])

  const loadTemplate = async () => {
    setIsLoading(true)
    setError(null)
    try {
      let data = await getTemplate(id)

      // Apply unsaved editor changes from localStorage (so render matches editor)
      const overrides = loadTemplateOverrides(id)
      if (overrides) {
        data = mergeTemplateWithOverrides(data, overrides)
      }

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

  const handleDownload = useCallback(async (format?: FormatPreset) => {
    if (!template || !rendererRef.current) return
    const fmt = format || selectedFormat
    if (!fmt) return

    setIsDownloading(true)
    setError(null)

    try {
      const dataUrl = rendererRef.current.exportPng(1)
      if (!dataUrl) {
        throw new Error('Failed to export image from canvas')
      }

      // Convert data URL to blob and trigger download
      const [header, base64] = dataUrl.split(',')
      const mime = header.match(/:(.*?);/)?.[1] || 'image/png'
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
      }
      const blob = new Blob([bytes], { type: mime })
      const blobUrl = URL.createObjectURL(blob)

      const safeName = template.name.replace(/[^a-zA-Z0-9-_ ]/g, '')
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = `${safeName}-${fmt.width}x${fmt.height}.png`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    } catch (err: any) {
      setError(err.message || 'Failed to download image')
    } finally {
      setIsDownloading(false)
    }
  }, [template, selectedFormat])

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
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-6">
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

  const inputLayers = template.layers.filter(l => l.requiresInput)
  const hasInputs = inputLayers.length > 0
  const allFilled = inputLayers.every(l => values[l.id]?.trim())

  // Current render dimensions (format or original)
  const renderW = selectedFormat?.width || template.width
  const renderH = selectedFormat?.height || template.height
  const isAdapted = renderW !== template.width || renderH !== template.height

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
          Fill in the fields, preview live, and download at your desired format.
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
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-6" style={{ minHeight: 600 }}>
        {/* Live Konva preview */}
        <div className="space-y-3">
          {/* Format selector bar */}
          <div className="flex items-center gap-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="gap-2">
                  <Monitor className="w-4 h-4" />
                  {selectedFormat?.label || 'Original'}
                  <span className="text-muted-foreground text-xs">({renderW}x{renderH})</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                <DropdownMenuLabel className="text-xs text-muted-foreground">Preview &amp; Download Format</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {formats.map((fmt) => (
                  <DropdownMenuItem
                    key={fmt.id}
                    onClick={() => setSelectedFormatId(fmt.id)}
                    className="flex flex-col items-start gap-0 cursor-pointer"
                  >
                    <span className="font-medium text-sm">
                      {fmt.label}
                      {fmt.id === selectedFormatId && ' \u2713'}
                    </span>
                    <span className="text-xs text-muted-foreground">{fmt.description}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {isAdapted && (
              <span className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded-full">
                Adapted from {template.width}x{template.height}
              </span>
            )}
          </div>

          <div
            ref={previewContainerRef}
            className="relative overflow-hidden rounded-lg flex items-center justify-center"
            style={{
              backgroundColor: '#e5e5e5',
              backgroundImage: 'radial-gradient(circle, rgba(0,0,0,0.06) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
              minHeight: 500,
            }}
          >
            <KonvaTemplateRenderer
              ref={rendererRef}
              width={renderW}
              height={renderH}
              nativeWidth={template.width}
              nativeHeight={template.height}
              layers={template.layers}
              values={values}
              background={template.background}
              previewUrl={template.previewUrl}
              containerWidth={containerSize.w}
              containerHeight={containerSize.h}
            />
          </div>
        </div>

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

              <div className="mt-6 pt-4 border-t space-y-3">
                <Button
                  onClick={() => handleDownload()}
                  disabled={isDownloading || !allFilled}
                  className="w-full gap-2"
                >
                  {isDownloading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {isDownloading ? 'Downloading...' : `Download PNG (${renderW}x${renderH})`}
                </Button>
                <p className="text-xs text-muted-foreground text-center">
                  {selectedFormat?.label || 'Original'} — {renderW}x{renderH}px
                </p>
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
    </div>
  )
}
