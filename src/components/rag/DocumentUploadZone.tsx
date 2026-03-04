'use client'

import { useState, useRef, useCallback } from 'react'
import {
  Upload,
  Link2,
  Youtube,
  FileText,
  Loader2,
  AlertCircle,
} from 'lucide-react'
import type { YouTubeAnalysis } from '@/types/brand-rag'

interface DocumentUploadZoneProps {
  onUploadComplete: () => void
  onYouTubeAnalysis?: (analysis: YouTubeAnalysis, documentId: string) => void
}

type UploadTab = 'file' | 'url' | 'youtube'

const TABS: { id: UploadTab; label: string; icon: typeof Upload; hint: string }[] = [
  { id: 'file', label: 'Upload File', icon: Upload, hint: 'PDF, DOCX, PPTX, or images up to 10 MB' },
  { id: 'url', label: 'Web Page', icon: Link2, hint: 'Any public web page' },
  { id: 'youtube', label: 'YouTube', icon: Youtube, hint: 'Full video analysis (transcript + visuals)' },
]

const YOUTUBE_STAGES = [
  'Fetching transcript...',
  'Extracting video frames...',
  'Analyzing visual content...',
  'Generating report...',
]

const ANALYSIS_STAGES = [
  'Uploading and indexing...',
  'Analyzing content...',
  'Extracting brand elements...',
  'Generating insights...',
]

const VALID_FILE_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/jpeg',
  'image/png',
  'image/webp',
]

const VALID_EXTENSIONS = ['.pdf', '.docx', '.pptx', '.jpg', '.jpeg', '.png', '.webp']

/**
 * Poll /api/rag/documents until the given document reaches 'completed' or 'failed'.
 * Also calls onStageAdvance(stageIndex) at timed intervals to drive the step UI forward.
 * Returns the final status string.
 */
async function pollUntilDone(
  documentId: string,
  onStageAdvance: (stage: number) => void,
): Promise<{ status: 'completed' | 'failed' | 'timeout'; errorMessage?: string }> {
  const POLL_MS = 2500
  const MAX_POLLS = 72 // ~3 minutes max

  // Schedule UI stage advances based on elapsed time after polling starts
  const stageSchedule = [
    { atMs: 5000, stage: 1 },   // → "Analyzing content..."
    { atMs: 12000, stage: 2 },  // → "Extracting brand elements..."
    { atMs: 20000, stage: 3 },  // → "Generating insights..."
  ]
  const startTime = Date.now()
  let lastStageScheduled = -1

  for (let i = 0; i < MAX_POLLS; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS))

    // Advance UI steps based on time
    const elapsed = Date.now() - startTime
    for (const entry of stageSchedule) {
      if (elapsed >= entry.atMs && entry.stage > lastStageScheduled) {
        onStageAdvance(entry.stage)
        lastStageScheduled = entry.stage
      }
    }

    try {
      const res = await fetch('/api/rag/documents')
      if (!res.ok) continue
      const data = await res.json()
      const doc = (data.documents as Array<{ id: string; status: string; error_message?: string }> | undefined)
        ?.find((d) => d.id === documentId)
      if (!doc) continue
      if (doc.status === 'completed') return { status: 'completed' }
      if (doc.status === 'failed') return { status: 'failed', errorMessage: doc.error_message }
    } catch {
      // network hiccup — keep polling
    }
  }

  return { status: 'timeout' }
}

export function DocumentUploadZone({ onUploadComplete, onYouTubeAnalysis }: DocumentUploadZoneProps) {
  const [activeTab, setActiveTab] = useState<UploadTab>('file')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [youtubeStage, setYoutubeStage] = useState(0)
  const [analysisStage, setAnalysisStage] = useState(0)
  const [allStagesDone, setAllStagesDone] = useState(false)
  const [showAnalysisStages, setShowAnalysisStages] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const uploadAndProcess = async (formDataOrBody: FormData | object, isFormData: boolean, fileName?: string) => {
    setUploading(true)
    setError(null)
    setAllStagesDone(false)

    const isFileUpload = !!fileName
    if (isFileUpload) {
      setShowAnalysisStages(true)
      setAnalysisStage(0)
    }

    try {
      // ── Step 1: Upload ──────────────────────────────────────────────────────
      const uploadRes = await fetch('/api/rag/upload', {
        method: 'POST',
        ...(isFormData
          ? { body: formDataOrBody as FormData }
          : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(formDataOrBody),
          }),
      })
      const uploadData = await uploadRes.json()
      if (!uploadRes.ok) throw new Error(uploadData.error || 'Upload failed')

      // ── Step 2: Kick off background processing (returns 202 immediately) ────
      const processRes = await fetch('/api/rag/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: uploadData.document.id }),
      })
      if (!processRes.ok) {
        const d = await processRes.json()
        throw new Error(d.error || 'Processing failed to start')
      }

      if (isFileUpload) {
        // ── Step 3: Poll until backend finishes, advancing UI steps as we go ──
        const result = await pollUntilDone(
          uploadData.document.id,
          (stage) => setAnalysisStage(stage),  // advance stage indicator
        )

        // Mark all steps complete in the UI
        setAllStagesDone(true)

        // Let user see the "all done" state for a moment
        await new Promise<void>((resolve) => setTimeout(resolve, 1000))

        if (result.status === 'failed') {
          throw new Error(result.errorMessage || 'Processing failed. Please try again.')
        }
        if (result.status === 'timeout') {
          throw new Error('Processing is taking longer than expected. Your document will appear in the list shortly.')
        }
      }

      // ── Finally: refresh the list (item will be 'Ready', not 'Learning') ───
      onUploadComplete()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setUploading(false)
      setShowAnalysisStages(false)
      setAnalysisStage(0)
      setAllStagesDone(false)
    }
  }

  const handleYouTubeAnalyze = async () => {
    if (!urlInput.trim()) {
      setError('Please paste a YouTube URL to continue.')
      return
    }

    try {
      new URL(urlInput.trim())
    } catch {
      setError('That doesn\'t look like a valid URL. Double-check and try again.')
      return
    }

    setUploading(true)
    setError(null)
    setYoutubeStage(0)

    const stageTimer = setInterval(() => {
      setYoutubeStage((prev) => Math.min(prev + 1, YOUTUBE_STAGES.length - 1))
    }, 8000)

    try {
      const res = await fetch('/api/rag/youtube/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlInput.trim() }),
      })

      clearInterval(stageTimer)

      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'YouTube analysis failed')

      if (onYouTubeAnalysis && data.analysis) {
        onYouTubeAnalysis(data.analysis, data.document_id)
      }

      setUrlInput('')
      onUploadComplete()
    } catch (err) {
      clearInterval(stageTimer)
      setError(err instanceof Error ? err.message : 'YouTube analysis failed. Please try again.')
    } finally {
      setUploading(false)
      setYoutubeStage(0)
    }
  }

  const handleFileUpload = async (file: File) => {
    const lowerName = file.name.toLowerCase()
    const hasValidType = VALID_FILE_TYPES.includes(file.type)
    const hasValidExt = VALID_EXTENSIONS.some(ext => lowerName.endsWith(ext))

    if (!hasValidType && !hasValidExt) {
      setError('Unsupported file. We accept PDF, DOCX, PPTX, JPG, PNG, and WEBP.')
      return
    }

    const formData = new FormData()
    formData.append('file', file)
    await uploadAndProcess(formData, true, file.name)
  }

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileUpload(file)
  }, [])

  const handleURLSubmit = async (type: 'url' | 'youtube') => {
    if (type === 'youtube') {
      await handleYouTubeAnalyze()
      return
    }

    if (!urlInput.trim()) {
      setError('Please paste a URL to continue.')
      return
    }

    try {
      new URL(urlInput.trim())
    } catch {
      setError('That doesn\'t look like a valid URL. Double-check and try again.')
      return
    }

    await uploadAndProcess({ url: urlInput.trim(), file_type: type }, false)
    setUrlInput('')
  }

  const activeHint = TABS.find(t => t.id === activeTab)?.hint

  return (
    <div className="bg-card rounded-2xl border p-6">
      <h3 className="text-lg font-semibold text-foreground mb-1">Add to your knowledge base</h3>
      <p className="text-sm text-muted-foreground mb-5">
        Brand guidelines, style docs, past articles, interviews — anything that captures how you sound and what you stand for.
      </p>

      <div className="flex gap-2 mb-5">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => { setActiveTab(tab.id); setError(null) }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${isActive ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-muted text-muted-foreground hover:bg-muted/80'
                }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          )
        })}
      </div>

      {activeTab === 'file' && (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-all ${dragOver ? 'border-primary bg-primary/5' : 'border-muted-foreground/20 hover:border-primary/40 hover:bg-muted/50'
            }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.pptx,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => { const file = e.target.files?.[0]; if (file) handleFileUpload(file) }}
          />
          <FileText className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-sm font-medium text-foreground mb-1">Drop your file here, or click to browse</p>
          <p className="text-xs text-muted-foreground">{activeHint}</p>
        </div>
      )}

      {activeTab === 'url' && (
        <div className="flex gap-3">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com/brand-guidelines"
            className="flex-1 px-4 py-3 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground"
            onKeyDown={(e) => e.key === 'Enter' && handleURLSubmit('url')}
          />
          <button
            onClick={() => handleURLSubmit('url')}
            disabled={uploading || !urlInput.trim()}
            className="px-6 py-3 bg-primary text-primary-foreground rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {uploading ? 'Adding...' : 'Add Page'}
          </button>
        </div>
      )}

      {activeTab === 'youtube' && (
        <div className="flex gap-3">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://youtube.com/watch?v=..."
            className="flex-1 px-4 py-3 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground"
            onKeyDown={(e) => e.key === 'Enter' && handleURLSubmit('youtube')}
            disabled={uploading}
          />
          <button
            onClick={() => handleURLSubmit('youtube')}
            disabled={uploading || !urlInput.trim()}
            className="px-6 py-3 bg-primary text-primary-foreground rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {uploading ? 'Analyzing...' : 'Analyze Video'}
          </button>
        </div>
      )}

      {/* YouTube progress steps */}
      {uploading && activeTab === 'youtube' && (
        <div className="mt-4 space-y-2">
          {YOUTUBE_STAGES.map((stage, i) => (
            <div
              key={stage}
              className={`flex items-center gap-2.5 text-sm transition-all ${i < youtubeStage
                ? 'text-emerald-600'
                : i === youtubeStage
                  ? 'text-primary'
                  : 'text-muted-foreground/30'
                }`}
            >
              {i < youtubeStage ? (
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              ) : i === youtubeStage ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <div className="w-4 h-4 shrink-0 rounded-full border border-muted-foreground/20" />
              )}
              {stage}
            </div>
          ))}
        </div>
      )}

      {/* File / image upload progress steps */}
      {uploading && showAnalysisStages && activeTab === 'file' && (
        <div className="mt-4 space-y-2">
          {ANALYSIS_STAGES.map((stage, i) => {
            const isDone = allStagesDone || i < analysisStage
            const isActive = !allStagesDone && i === analysisStage
            return (
              <div
                key={stage}
                className={`flex items-center gap-2.5 text-sm transition-all duration-300 ${isDone
                  ? 'text-emerald-600'
                  : isActive
                    ? 'text-primary'
                    : 'text-muted-foreground/30'
                  }`}
              >
                {isDone ? (
                  <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                ) : isActive ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <div className="w-4 h-4 shrink-0 rounded-full border border-muted-foreground/20" />
                )}
                {stage}
              </div>
            )
          })}
          {allStagesDone && (
            <p className="text-xs text-emerald-600 font-medium pt-1">✓ All done! Adding to your library...</p>
          )}
        </div>
      )}

      {/* URL upload — simple spinner (no step phases) */}
      {uploading && activeTab === 'url' && (
        <div className="mt-4 flex items-center gap-2.5 text-sm text-primary">
          <Loader2 className="w-4 h-4 animate-spin" />
          Uploading and indexing — this might take a moment...
        </div>
      )}

      {error && (
        <div className="mt-4 flex items-start gap-2.5 bg-destructive/5 border border-destructive/20 text-destructive px-4 py-3 rounded-xl text-sm">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          {error}
        </div>
      )}
    </div>
  )
}
