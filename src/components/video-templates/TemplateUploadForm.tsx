'use client'

import { useState, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Upload, Loader2, FileDown, Sparkles, X } from 'lucide-react'
import type { VideoOverlayTemplateCategory } from '@/types'
import { GrowingTextarea } from '@/components/ui/growing-textarea'

interface TemplateUploadFormProps {
  userId: string
  onUploaded: () => void
}

const CATEGORIES: { value: VideoOverlayTemplateCategory; label: string }[] = [
  { value: 'overlay', label: 'Overlay' },
  { value: 'caption', label: 'Caption' },
  { value: 'transition', label: 'Transition' },
  { value: 'intro', label: 'Intro' },
  { value: 'outro', label: 'Outro' },
]

const MAX_AEP_SIZE_MB = 100
const MAX_AEP_SIZE_BYTES = MAX_AEP_SIZE_MB * 1024 * 1024
const MAX_PREVIEW_SIZE_MB = 10
const MAX_PREVIEW_SIZE_BYTES = MAX_PREVIEW_SIZE_MB * 1024 * 1024

function sanitizeFileName(name: string): string {
  // Strip path separators and anything outside the safe regex used by the upload-url route
  return name.replace(/[^\w.\- ]+/g, '_')
}

function fileNameToTitle(name: string): string {
  return name
    .replace(/\.aep$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim()
}

function fileNameToId(name: string): string {
  return name
    .replace(/\.aep$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

/** Parse scan_ae_template JSON output and extract fields */
function parseScanOutput(json: string): {
  name?: string
  duration?: number
  fps?: number
  dimensions?: { width: number; height: number }
  fonts_required?: string[]
  fields?: Record<string, { type: string; default: string }>
} | null {
  try {
    const data = JSON.parse(json)
    const mainComp = data.comps?.[0]
    if (!mainComp) return null

    const fields: Record<string, { type: string; default: string }> = {}
    for (const tl of mainComp.textLayers || []) {
      const key = tl.name?.toLowerCase().replace(/\s+/g, '_') || `text_${tl.index}`
      fields[key] = { type: 'text', default: tl.text || '' }
    }

    return {
      name: mainComp.name,
      duration: mainComp.duration,
      fps: mainComp.frameRate,
      dimensions: { width: mainComp.width, height: mainComp.height },
      fonts_required: data.fonts_used || [],
      fields,
    }
  } catch {
    return null
  }
}

export function TemplateUploadForm({ userId, onUploaded }: TemplateUploadFormProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<VideoOverlayTemplateCategory>('overlay')
  const [tags, setTags] = useState('')
  const [duration, setDuration] = useState('')
  const [fps, setFps] = useState('29.97')
  const [fontsRequired, setFontsRequired] = useState('')
  const [source, setSource] = useState('custom')
  const [aepFile, setAepFile] = useState<File | null>(null)
  const [previewFile, setPreviewFile] = useState<File | null>(null)
  const [previewVideoFile, setPreviewVideoFile] = useState<File | null>(null)
  const [fields, setFields] = useState<Record<string, { type: string; default: string }>>({})
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [scanJson, setScanJson] = useState('')
  const [scanApplied, setScanApplied] = useState(false)

  const handleFileDrop = useCallback((file: File) => {
    if (!file.name.endsWith('.aep')) {
      setError('Only .aep files are accepted')
      return
    }
    if (file.size > MAX_AEP_SIZE_BYTES) {
      setError(`File too large: ${(file.size / 1024 / 1024).toFixed(1)} MB (max ${MAX_AEP_SIZE_MB} MB)`)
      return
    }
    setAepFile(file)
    setError(null)
    // Auto-fill name from filename if empty
    if (!name) {
      setName(fileNameToTitle(file.name))
    }
  }, [name])

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileDrop(file)
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault()
    setIsDragging(true)
  }

  function handleApplyScan() {
    const parsed = parseScanOutput(scanJson)
    if (!parsed) {
      setError('Could not parse scan output. Paste the full JSON from scan_ae_template.')
      return
    }
    if (parsed.name && !name) setName(parsed.name)
    if (parsed.duration) setDuration(String(parsed.duration))
    if (parsed.fps) setFps(String(parsed.fps))
    if (parsed.fonts_required?.length) setFontsRequired(parsed.fonts_required.join(', '))
    if (parsed.dimensions) setDimensions(parsed.dimensions)
    if (parsed.fields) setFields(parsed.fields)
    setScanApplied(true)
    setError(null)
  }

  function clearFile() {
    setAepFile(null)
    setScanApplied(false)
    setScanJson('')
    setFields({})
    setDimensions(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !aepFile) {
      setError('Name and .aep file are required')
      return
    }

    if (aepFile.size > MAX_AEP_SIZE_BYTES) {
      setError(`File too large: ${(aepFile.size / 1024 / 1024).toFixed(1)} MB (max ${MAX_AEP_SIZE_MB} MB)`)
      return
    }
    if (previewFile && previewFile.size > MAX_PREVIEW_SIZE_BYTES) {
      setError(`Preview too large: ${(previewFile.size / 1024 / 1024).toFixed(1)} MB (max ${MAX_PREVIEW_SIZE_MB} MB)`)
      return
    }

    setIsUploading(true)
    setError(null)
    setSuccess(false)

    try {
      const supabase = createClient()
      const templateId = fileNameToId(name)
      const aepFileName = sanitizeFileName(aepFile.name)
      const previewFileName = previewFile ? sanitizeFileName(previewFile.name) : null

      // 1. Ask the admin-gated server route for signed upload URLs.
      //    Server uses service_role; storage RLS rejects direct client writes.
      const urlRes = await fetch('/api/ae-templates/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId,
          aepFileName,
          previewFileName,
        }),
      })
      if (!urlRes.ok) {
        const data = await urlRes.json().catch(() => ({}))
        throw new Error(data.error || `Failed to get upload URL (${urlRes.status})`)
      }
      const { aep: aepSigned, preview: previewSigned } = await urlRes.json()

      // 2. Upload .aep via the signed URL
      const { error: aepError } = await supabase.storage
        .from('video_overlay_templates')
        .uploadToSignedUrl(aepSigned.path, aepSigned.token, aepFile)
      if (aepError) throw new Error(`Failed to upload .aep: ${aepError.message}`)

      // 3. Upload preview (if provided) via its signed URL
      let previewUrl: string | null = null
      if (previewFile && previewSigned) {
        const { error: prevError } = await supabase.storage
          .from('video_overlay_previews')
          .uploadToSignedUrl(previewSigned.path, previewSigned.token, previewFile)
        if (prevError) throw new Error(`Failed to upload preview: ${prevError.message}`)
        previewUrl = previewSigned.publicUrl
      }

      // 3. Upload preview video to PUBLIC bucket
      let previewVideoUrl: string | null = null
      if (previewVideoFile) {
        const videoPath = `${templateId}/preview.mp4`
        const { error: vidError } = await supabase.storage
          .from('video_overlay_previews')
          .upload(videoPath, previewVideoFile, { upsert: true })

        if (vidError) throw new Error(`Failed to upload preview video: ${vidError.message}`)

        const { data: vidUrlData } = supabase.storage
          .from('video_overlay_previews')
          .getPublicUrl(videoPath)
        previewVideoUrl = vidUrlData.publicUrl
      }

      const aepBucketPath = `${templateId}/${aepFileName}`

      // 4. POST metadata to API route
      const res = await fetch('/api/ae-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: templateId,
          name: name.trim(),
          description: description.trim() || null,
          category,
          tags: tags.split(',').map(t => t.trim()).filter(Boolean),
          preview_url: previewUrl,
          preview_video_url: previewVideoUrl,
          thumbnail_url: previewUrl,
          dimensions: dimensions || {},
          duration: duration ? parseFloat(duration) : null,
          fps: fps ? parseFloat(fps) : null,
          fonts_required: fontsRequired.split(',').map(f => f.trim()).filter(Boolean),
          source,
          aep_bucket_path: aepBucketPath,
          file_size_bytes: aepFile.size,
          fields: Object.keys(fields).length > 0 ? fields : {},
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to register template')
      }

      setSuccess(true)
      setName('')
      setDescription('')
      setTags('')
      setDuration('')
      setFps('29.97')
      setFontsRequired('')
      setAepFile(null)
      setPreviewFile(null)
      setPreviewVideoFile(null)
      setFields({})
      setDimensions(null)
      setScanJson('')
      setScanApplied(false)
      onUploaded()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setIsUploading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-2xl">
      {/* Drop Zone */}
      <div
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={() => setIsDragging(false)}
        className={`relative rounded-xl border-2 border-dashed transition-all p-8 text-center cursor-pointer ${
          isDragging
            ? 'border-primary bg-primary/5'
            : aepFile
              ? 'border-green-500/50 bg-green-500/5'
              : 'border-border hover:border-muted-foreground/30 hover:bg-muted/20'
        }`}
        onClick={() => {
          if (!aepFile) {
            const input = document.createElement('input')
            input.type = 'file'
            input.accept = '.aep'
            input.onchange = (e) => {
              const file = (e.target as HTMLInputElement).files?.[0]
              if (file) handleFileDrop(file)
            }
            input.click()
          }
        }}
      >
        {aepFile ? (
          <div className="flex items-center justify-center gap-3">
            <FileDown className="w-6 h-6 text-green-600" />
            <div className="text-left">
              <p className="text-sm font-semibold text-foreground font-sans">{aepFile.name}</p>
              <p className="text-xs text-muted-foreground font-sans">
                {(aepFile.size / 1024 / 1024).toFixed(1)} MB
              </p>
            </div>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); clearFile() }}
              className="ml-2 p-1 rounded-full hover:bg-muted transition-colors"
            >
              <X className="w-4 h-4 text-muted-foreground" />
            </button>
          </div>
        ) : (
          <>
            <Upload className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
            <p className="text-sm text-muted-foreground font-sans">
              Drop .aep file here or click to browse
            </p>
          </>
        )}
      </div>

      {/* Scan JSON paste area */}
      {aepFile && (
        <div className="rounded-xl border border-border bg-muted/10 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <p className="text-xs font-semibold text-foreground font-sans">Auto-fill from scan</p>
          </div>
          <p className="text-xs text-muted-foreground font-sans">
            Run this in Claude Code, then paste the output below:
          </p>
          <code className="block text-xs font-mono bg-muted/50 rounded-lg p-2 text-foreground select-all">
            scan_ae_template(aep_path=&quot;/path/to/{aepFile.name}&quot;)
          </code>
          <GrowingTextarea
            value={scanJson}
            onChange={e => { setScanJson(e.target.value); setScanApplied(false) }}
            placeholder="Paste scan_ae_template JSON output here..."
            minRows={4}
            maxRows={14}
            expandLabel="Edit scan JSON"
            wrapperClassName="w-full"
            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleApplyScan}
              disabled={!scanJson.trim() || scanApplied}
              className="gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {scanApplied ? 'Applied!' : 'Auto-fill fields'}
            </Button>
            {scanApplied && (
              <span className="text-xs text-green-600 font-sans">Fields populated from scan</span>
            )}
          </div>
        </div>
      )}

      {/* Name */}
      <div>
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
          Template Name *
        </label>
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="e.g. Party Instagram Story"
          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          required
        />
        {name && (
          <p className="text-xs text-muted-foreground font-mono mt-1">
            ID: {fileNameToId(name)}
          </p>
        )}
      </div>

      {/* Description */}
      <div>
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
          Description
        </label>
        <input
          type="text"
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Short description for the catalog card"
          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
        />
      </div>

      {/* Category + Source row */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
            Category *
          </label>
          <select
            value={category}
            onChange={e => setCategory(e.target.value as VideoOverlayTemplateCategory)}
            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          >
            {CATEGORIES.map(c => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
            Source
          </label>
          <select
            value={source}
            onChange={e => setSource(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          >
            <option value="custom">Custom</option>
            <option value="MotionElements">MotionElements</option>
            <option value="Envato">Envato</option>
          </select>
        </div>
      </div>

      {/* Tags */}
      <div>
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
          Tags (comma-separated)
        </label>
        <input
          type="text"
          value={tags}
          onChange={e => setTags(e.target.value)}
          placeholder="e.g. social_story, party, event"
          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
        />
      </div>

      {/* Duration + FPS + Dimensions row */}
      <div className="grid grid-cols-3 gap-4">
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
            Duration (s)
          </label>
          <input
            type="number"
            step="0.01"
            value={duration}
            onChange={e => setDuration(e.target.value)}
            placeholder="15.02"
            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
            FPS
          </label>
          <input
            type="number"
            step="0.01"
            value={fps}
            onChange={e => setFps(e.target.value)}
            placeholder="29.97"
            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
            Dimensions
          </label>
          <p className="px-3 py-2 text-sm font-sans text-muted-foreground">
            {dimensions ? `${dimensions.width}x${dimensions.height}` : 'From scan'}
          </p>
        </div>
      </div>

      {/* Fonts */}
      <div>
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
          Required Fonts (comma-separated)
        </label>
        <input
          type="text"
          value={fontsRequired}
          onChange={e => setFontsRequired(e.target.value)}
          placeholder="e.g. Impact, HelveticaNeueLTPro-Bd"
          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
        />
      </div>

      {/* Detected fields from scan */}
      {Object.keys(fields).length > 0 && (
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
            Detected Text Fields
          </label>
          <div className="space-y-1">
            {Object.entries(fields).map(([key, val]) => (
              <div key={key} className="flex items-center gap-2 text-xs font-sans">
                <span className="font-mono text-primary bg-primary/5 rounded px-1.5 py-0.5">{key}</span>
                <span className="text-muted-foreground">= &quot;{val.default}&quot;</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Preview image */}
      <div>
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
          Preview Image (optional)
        </label>
        <input
          type="file"
          accept="image/*"
          onChange={e => setPreviewFile(e.target.files?.[0] || null)}
          className="w-full text-sm font-sans file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20"
        />
      </div>

      {/* Preview video */}
      <div>
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans block mb-1">
          Preview Video — MP4 (optional)
        </label>
        <input
          type="file"
          accept="video/mp4"
          onChange={e => setPreviewVideoFile(e.target.files?.[0] || null)}
          className="w-full text-sm font-sans file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20"
        />
        {previewVideoFile && (
          <p className="text-xs text-muted-foreground font-sans mt-1">
            {(previewVideoFile.size / 1024 / 1024).toFixed(1)} MB
          </p>
        )}
      </div>

      {/* Error / Success */}
      {error && (
        <p className="text-sm text-red-500 font-sans">{error}</p>
      )}
      {success && (
        <p className="text-sm text-green-600 font-sans">Template uploaded and registered!</p>
      )}

      {/* Submit */}
      <Button type="submit" disabled={isUploading || !name.trim() || !aepFile} className="gap-2">
        {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
        {isUploading ? 'Uploading...' : 'Upload Template'}
      </Button>
    </form>
  )
}
