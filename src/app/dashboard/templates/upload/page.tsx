'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { ArrowLeft, ChevronDown, ChevronUp, Info } from 'lucide-react'
import { DragDropZone } from '@/components/figma/DragDropZone'
import { convertTemplate } from '@/lib/figma/api'
import { parseSvgToTemplate } from '@/lib/figma/svg-parser'
import type { ConvertResponse } from '@/lib/figma/api'
import Link from 'next/link'

export default function UploadTemplatePage() {
  const router = useRouter()
  const [showGuide, setShowGuide] = useState(false)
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

      // Auto-redirect to first template if only one was created
      if (response.templates_created === 1 && response.templates[0]) {
        setTimeout(() => {
          router.push(`/dashboard/templates/${response.templates[0].id}`)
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

      // Send parsed data to convert-svg API
      const res = await fetch('/api/figma/convert-svg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template, images }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Conversion failed (${res.status})`)
      }
      const response = await res.json() as ConvertResponse
      setResult(response)

      // Auto-redirect to first template if only one was created
      if (response.templates_created === 1 && response.templates[0]) {
        setTimeout(() => {
          router.push(`/dashboard/templates/${response.templates[0].id}`)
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

      {/* Design Guide */}
      <div className="mb-6 rounded-xl border bg-card overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGuide(!showGuide)}
          className="w-full flex items-center justify-between p-4 text-left hover:bg-muted/50 transition-colors"
        >
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-primary" />
            <span className="text-sm font-semibold text-foreground">How to design templates for best results</span>
          </div>
          {showGuide ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
        </button>

        {showGuide && (
          <div className="px-4 pb-4 space-y-4 text-sm text-muted-foreground border-t pt-4">
            {/* Using the Plugin */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Using the Figma Plugin</h3>
              <ol className="space-y-1 list-decimal list-inside">
                <li><strong className="text-foreground">Install</strong> the <a href="https://www.figma.com/community/plugin/1601619411524108730" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Figmatic Template Exporter</a> plugin from Figma Community.</li>
                <li><strong className="text-foreground">Run</strong> the plugin: right-click on your canvas &rarr; Plugins &rarr; Figmatic Template Exporter. Select your frames and click <strong className="text-foreground">Export</strong>.</li>
                <li><strong className="text-foreground">Upload</strong> the exported JSON file below — each frame becomes a separate template.</li>
              </ol>
              <p className="mt-1.5 text-xs">For detailed setup instructions, visit the <Link href="/dashboard/templates/plugin" className="text-primary hover:underline">Plugin page</Link>.</p>
            </div>

            {/* Layer Structure */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Layer Structure</h3>
              <ul className="space-y-1 list-disc list-inside">
                <li>Keep every element as a <strong className="text-foreground">direct child</strong> of the top-level frame — avoid deeply nested groups.</li>
                <li>Each text, image, shape, and decorative element should be its own <strong className="text-foreground">separate layer</strong>.</li>
                <li>Name layers descriptively (e.g. &quot;headline&quot;, &quot;subtitle&quot;, &quot;credit&quot;, &quot;image 1&quot;).</li>
              </ul>
            </div>

            {/* Images */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Images</h3>
              <ul className="space-y-1 list-disc list-inside">
                <li>Place background images as a <strong className="text-foreground">RECTANGLE with Image fill</strong> directly in the frame.</li>
                <li>Images larger than 200px are detected as replaceable — users can provide their own image URL.</li>
                <li>Smaller images (logos, icons) are treated as static decorative elements.</li>
              </ul>
            </div>

            {/* Masks & Clip Shapes */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Masks & Clip Shapes</h3>
              <ul className="space-y-1 list-disc list-inside">
                <li><strong className="text-foreground">Do NOT group</strong> mask shapes with images. The plugin exports grouped elements as a single merged layer.</li>
                <li>Place clip shapes (circles, custom shapes) as <strong className="text-foreground">separate top-level elements</strong> above the image layer.</li>
                <li>This lets users move the image and mask independently in the editor.</li>
              </ul>
            </div>

            {/* Text Layers */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Text Layers</h3>
              <ul className="space-y-1 list-disc list-inside">
                <li>Use Figma <strong className="text-foreground">TEXT</strong> layers — the system auto-detects font, size, color, and alignment.</li>
                <li>Text layers are auto-classified by name patterns: &quot;headline&quot;, &quot;subtitle&quot;, &quot;credit&quot;, &quot;body_text&quot;, etc.</li>
                <li>Add <strong className="text-foreground">[static]</strong> to a text layer name to make it non-editable (e.g. &quot;BREAKING NEWS [static]&quot;).</li>
              </ul>
            </div>

            {/* Colored Backgrounds on Text */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Text with Colored Background</h3>
              <ul className="space-y-1 list-disc list-inside">
                <li>Put the text inside a <strong className="text-foreground">Frame with a solid fill</strong> — the system will auto-merge them into one text layer with a background color.</li>
                <li>This works best when the frame has exactly <strong className="text-foreground">one text child</strong>.</li>
              </ul>
            </div>

            {/* Shapes & Overlays */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Shapes & Overlays</h3>
              <ul className="space-y-1 list-disc list-inside">
                <li>Rectangles with <strong className="text-foreground">solid fills</strong> are detected as shapes (banner bars, buttons).</li>
                <li>Large elements with <strong className="text-foreground">gradient fills</strong> covering &gt;30% of the frame are detected as overlays.</li>
                <li>Vectors, boolean operations, and small elements are treated as static decorative layers.</li>
              </ul>
            </div>

            {/* Canvas Size */}
            <div>
              <h3 className="font-semibold text-foreground mb-1.5">Recommended Settings</h3>
              <ul className="space-y-1 list-disc list-inside">
                <li>Canvas size: <strong className="text-foreground">1080 x 1350px</strong> (Instagram portrait) or <strong className="text-foreground">1080 x 1080px</strong> (square).</li>
                <li>Enable <strong className="text-foreground">&quot;Clip content&quot;</strong> on frames that should crop their children (e.g. image containers).</li>
                <li>Use the A47 Figma plugin to export — it captures layer previews and image data automatically.</li>
              </ul>
            </div>
          </div>
        )}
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
        <div className="mt-6 flex items-start gap-3 p-4 rounded-xl border border-destructive/20 bg-destructive/5">
          <svg className="w-5 h-5 text-destructive shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div>
            <p className="text-sm font-semibold text-foreground">Conversion Failed</p>
            <p className="text-sm text-muted-foreground mt-1">{error}</p>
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
