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

interface DocumentUploadZoneProps {
  onUploadComplete: () => void
}

type UploadTab = 'file' | 'url' | 'youtube'

const TABS: { id: UploadTab; label: string; icon: typeof Upload; hint: string }[] = [
  { id: 'file', label: 'Upload File', icon: Upload, hint: 'PDF or DOCX up to 10 MB' },
  { id: 'url', label: 'Web Page', icon: Link2, hint: 'Any public web page' },
  { id: 'youtube', label: 'YouTube', icon: Youtube, hint: 'Video transcript' },
]

export function DocumentUploadZone({ onUploadComplete }: DocumentUploadZoneProps) {
  const [activeTab, setActiveTab] = useState<UploadTab>('file')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const uploadAndProcess = async (formDataOrBody: FormData | object, isFormData: boolean) => {
    setUploading(true)
    setError(null)

    try {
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

      await fetch('/api/rag/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: uploadData.document.id }),
      })

      onUploadComplete()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setUploading(false)
    }
  }

  const handleFileUpload = async (file: File) => {
    const validTypes = [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]

    if (!validTypes.includes(file.type) && !file.name.endsWith('.pdf') && !file.name.endsWith('.docx')) {
      setError('We only support PDF and DOCX files right now.')
      return
    }

    const formData = new FormData()
    formData.append('file', file)
    await uploadAndProcess(formData, true)
  }

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileUpload(file)
  }, [])

  const handleURLSubmit = async (type: 'url' | 'youtube') => {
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
          <input ref={fileInputRef} type="file" accept=".pdf,.docx" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) handleFileUpload(file) }} />
          <FileText className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-sm font-medium text-foreground mb-1">Drop your file here, or click to browse</p>
          <p className="text-xs text-muted-foreground">{activeHint}</p>
        </div>
      )}

      {activeTab === 'url' && (
        <div className="flex gap-3">
          <input type="url" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="https://example.com/brand-guidelines" className="flex-1 px-4 py-3 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground" onKeyDown={(e) => e.key === 'Enter' && handleURLSubmit('url')} />
          <button onClick={() => handleURLSubmit('url')} disabled={uploading || !urlInput.trim()} className="px-6 py-3 bg-primary text-primary-foreground rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">{uploading ? 'Adding...' : 'Add Page'}</button>
        </div>
      )}

      {activeTab === 'youtube' && (
        <div className="flex gap-3">
          <input type="url" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="https://youtube.com/watch?v=..." className="flex-1 px-4 py-3 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground" onKeyDown={(e) => e.key === 'Enter' && handleURLSubmit('youtube')} />
          <button onClick={() => handleURLSubmit('youtube')} disabled={uploading || !urlInput.trim()} className="px-6 py-3 bg-primary text-primary-foreground rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">{uploading ? 'Adding...' : 'Add Video'}</button>
        </div>
      )}

      {uploading && (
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
