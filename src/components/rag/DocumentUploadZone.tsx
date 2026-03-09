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
import type { YouTubeAnalysis, DocumentFileType, DocumentStatus } from '@/types/brand-rag'

interface UploadedDocument {
  id: string
  file_name: string
  file_type: DocumentFileType
  status: DocumentStatus
}

interface DocumentUploadZoneProps {
  onUploadComplete: (doc?: UploadedDocument) => void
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

const FILE_STAGES = [
  'Uploading document...',
  'Starting analysis...',
  'Processing in background...',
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

export function DocumentUploadZone({ onUploadComplete, onYouTubeAnalysis }: DocumentUploadZoneProps) {
  const [activeTab, setActiveTab] = useState<UploadTab>('file')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [youtubeStage, setYoutubeStage] = useState(0)
  const [fileStage, setFileStage] = useState(0)
  const [allFileStagesDone, setAllFileStagesDone] = useState(false)
  const [showFileStages, setShowFileStages] = useState(false)
  const [uploadingType, setUploadingType] = useState<UploadTab | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const uploadAndProcess = useCallback(async (formDataOrBody: FormData | object, isFormData: boolean, fileName?: string) => {
    setUploading(true)
    setError(null)
    setAllFileStagesDone(false)

    const isFileUpload = !!fileName
    if (isFileUpload) {
      setUploadingType('file')
      setShowFileStages(true)
      setFileStage(0)
    } else {
      setUploadingType('url')
    }

    try {
      // ── Stage 0: Uploading document... ────────────────────────────────────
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

      if (isFileUpload) setFileStage(1) // Starting analysis...

      // ── Stage 1: Starting analysis... ─────────────────────────────────────
      const processRes = await fetch('/api/rag/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: uploadData.document.id }),
      })
      if (!processRes.ok) {
        const d = await processRes.json()
        throw new Error(d.error || 'Processing failed to start')
      }

      if (isFileUpload) setFileStage(2) // Processing in background...

      // Brief pause to show final stage
      await new Promise<void>((resolve) => setTimeout(resolve, 600))

      // Mark all steps done
      setAllFileStagesDone(true)
      await new Promise<void>((resolve) => setTimeout(resolve, 500))

      // Hand off to list — document appears with "Learning..." status
      // Background polling in the page will update to "Ready" when done
      onUploadComplete({
        id: uploadData.document.id,
        file_name: uploadData.document.file_name,
        file_type: uploadData.document.file_type,
        status: 'processing',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setUploading(false)
      setUploadingType(null)
      setShowFileStages(false)
      setFileStage(0)
      setAllFileStagesDone(false)
    }
  }, [onUploadComplete])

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
    setUploadingType('youtube')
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
      setUploadingType(null)
      setYoutubeStage(0)
    }
  }

  const handleFileUpload = useCallback(async (file: File) => {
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
  }, [uploadAndProcess])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileUpload(file)
  }, [handleFileUpload])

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

      {/* YouTube progress steps — only when YouTube upload is active */}
      {uploadingType === 'youtube' && (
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

      {/* File upload progress steps — only when file upload is active */}
      {uploadingType === 'file' && showFileStages && (
        <div className="mt-4 space-y-2">
          {FILE_STAGES.map((stage, i) => {
            const isDone = allFileStagesDone || i < fileStage
            const isActive = !allFileStagesDone && i === fileStage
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
          {allFileStagesDone && (
            <p className="text-xs text-emerald-600 font-medium pt-1">Done! Adding to your library...</p>
          )}
        </div>
      )}

      {/* URL upload — simple spinner */}
      {uploadingType === 'url' && (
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
