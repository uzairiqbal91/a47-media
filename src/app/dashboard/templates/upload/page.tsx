'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { ArrowLeft } from 'lucide-react'
import { DragDropZone } from '@/components/figma/DragDropZone'
import { convertTemplate, convertSvgTemplate } from '@/lib/figma/api'
import { parseSvgToTemplate } from '@/lib/figma/svg-parser'
import { saveFlattenMetadata } from '@/lib/figma/template-storage'
import type { ConvertResponse } from '@/lib/figma/api'
import Link from 'next/link'

export default function UploadTemplatePage() {
  const router = useRouter()
  const [isConverting, setIsConverting] = useState(false)
  const [result, setResult] = useState<ConvertResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleFileSelect = async (_file: File, content: Record<string, unknown>) => {
    setIsConverting(true)
    setError(null)
    setResult(null)

    try {
      const response = await convertTemplate(content)
      setResult(response)

      // Store flatten metadata (fill colors, border radii) for each template
      if (response._fillColorMap || response._borderRadiusMap) {
        for (const tpl of response.templates) {
          saveFlattenMetadata(tpl.template_id, {
            fillColorMap: response._fillColorMap,
            borderRadiusMap: response._borderRadiusMap,
          })
        }
      }

      // Auto-redirect to first template if only one was created
      if (response.templates_created === 1 && response.templates[0]) {
        setTimeout(() => {
          router.push(`/dashboard/templates/${response.templates[0].template_id}`)
        }, 1500)
      }
    } catch (err: any) {
      setError(err.message || 'Failed to convert template')
    } finally {
      setIsConverting(false)
    }
  }

  const handleSvgSelect = async (file: File, svgString: string) => {
    setIsConverting(true)
    setError(null)
    setResult(null)

    try {
      // Parse SVG client-side
      const templateName = file.name.replace(/\.svg$/i, '')
      const { template, images } = parseSvgToTemplate(svgString, templateName)

      if (template.layers.length === 0) {
        setError('No layers found in the SVG file. Make sure you exported a Figma frame with visible content.')
        setIsConverting(false)
        return
      }

      // Send parsed data to API
      const response = await convertSvgTemplate(template, images)
      setResult(response)

      // Auto-redirect to first template if only one was created
      if (response.templates_created === 1 && response.templates[0]) {
        setTimeout(() => {
          router.push(`/dashboard/templates/${response.templates[0].template_id}`)
        }, 1500)
      }
    } catch (err: any) {
      setError(err.message || 'Failed to convert SVG template')
    } finally {
      setIsConverting(false)
    }
  }

  return (
    <div className="p-8 max-w-2xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <Link
          href="/dashboard/templates"
          className="text-sm text-muted-foreground hover:text-primary transition-colors mb-4 inline-flex items-center gap-1"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Templates
        </Link>
        <h1 className="text-2xl font-display font-bold text-foreground mt-2">Upload Template</h1>
        <p className="text-muted-foreground mt-1">
          Upload a JSON file from the Figma plugin, or an SVG exported from Figma.
        </p>
      </div>

      {/* Drop Zone */}
      <DragDropZone
        onFileSelect={handleFileSelect}
        onSvgSelect={handleSvgSelect}
        isLoading={isConverting}
      />

      {/* Converting State */}
      {isConverting && (
        <div className="mt-6 flex items-center gap-3 p-4 rounded-xl bg-primary/5 border border-primary/20">
          <svg className="animate-spin h-5 w-5 text-primary" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          <p className="text-sm font-medium text-primary">Converting template...</p>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="mt-6 flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200">
          <svg className="w-5 h-5 text-red-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div>
            <p className="text-sm font-semibold text-red-900">Conversion Failed</p>
            <p className="text-sm text-red-700 mt-1">{error}</p>
          </div>
        </div>
      )}

      {/* Success */}
      {result && (
        <div className="mt-6 space-y-4">
          <div className="flex items-start gap-3 p-4 rounded-xl bg-green-50 border border-green-200">
            <svg className="w-5 h-5 text-green-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            <div>
              <p className="text-sm font-semibold text-green-900">
                {result.templates_created} template{result.templates_created !== 1 ? 's' : ''} created
              </p>
              {result.templates_created === 1 && (
                <p className="text-sm text-green-700 mt-1">Redirecting to template editor...</p>
              )}
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200">
              <p className="text-sm font-semibold text-amber-900 mb-2">Warnings</p>
              <ul className="list-disc list-inside text-sm text-amber-700 space-y-1">
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {result.templates_created > 1 && (
            <Link href="/dashboard/templates">
              <Button size="sm">
                View All Templates
              </Button>
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
