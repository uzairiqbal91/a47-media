'use client'

import { useState } from 'react'
import { FileText, Link2, Youtube, Trash2, RefreshCw, RotateCcw, Loader2, Inbox, BarChart3 } from 'lucide-react'
import type { BrandDocument, DocumentFileType, YouTubeAnalysis } from '@/types/brand-rag'
import { YouTubeAnalysisView } from './YouTubeAnalysisView'

interface DocumentLibraryProps {
  documents: BrandDocument[]
  onRefresh: () => void
}

const FILE_ICONS: Record<DocumentFileType, { icon: typeof FileText; color: string; bg: string }> = {
  pdf:     { icon: FileText, color: 'text-red-600',     bg: 'bg-red-50' },
  docx:    { icon: FileText, color: 'text-blue-600',    bg: 'bg-blue-50' },
  url:     { icon: Link2,    color: 'text-emerald-600', bg: 'bg-emerald-50' },
  youtube: { icon: Youtube,  color: 'text-red-500',     bg: 'bg-red-50' },
}

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  pending:     { label: 'Queued',      color: 'bg-yellow-100 text-yellow-700' },
  processing:  { label: 'Learning...', color: 'bg-blue-100 text-blue-700' },
  completed:   { label: 'Ready',       color: 'bg-emerald-100 text-emerald-700' },
  failed:      { label: 'Failed',      color: 'bg-red-100 text-red-700' },
}

export function DocumentLibrary({ documents, onRefresh }: DocumentLibraryProps) {
  const [deleting, setDeleting] = useState<string | null>(null)
  const [retrying, setRetrying] = useState<string | null>(null)
  const [viewingAnalysis, setViewingAnalysis] = useState<YouTubeAnalysis | null>(null)

  const handleRetry = async (docId: string) => {
    setRetrying(docId)
    try {
      await fetch('/api/rag/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: docId }),
      })
      onRefresh()
    } catch (err) {
      console.error('Retry error:', err)
    } finally { setRetrying(null) }
  }

  const handleDelete = async (docId: string) => {
    if (!confirm('Remove this document? Its knowledge will be forgotten by the AI.')) return
    setDeleting(docId)
    try {
      const res = await fetch(`/api/rag/documents/${docId}`, { method: 'DELETE' })
      if (!res.ok) { const data = await res.json(); throw new Error(data.error || 'Delete failed') }
      onRefresh()
    } catch (err) {
      console.error('Delete error:', err)
      alert(err instanceof Error ? err.message : 'Could not remove document.')
    } finally { setDeleting(null) }
  }

  const handleViewAnalysis = (doc: BrandDocument) => {
    const analysis = doc.metadata?.youtube_analysis as YouTubeAnalysis | undefined
    if (analysis) {
      setViewingAnalysis(analysis)
    }
  }

  const formatFileSize = (bytes: number | null) => {
    if (!bytes) return ''
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const formatDate = (dateStr: string) => new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

  if (documents.length === 0) {
    return (
      <div className="bg-white/60 backdrop-blur-sm rounded-2xl border border-white/80 p-12 text-center">
        <Inbox className="w-12 h-12 text-neutral-200 mx-auto mb-4" />
        <h4 className="text-base font-semibold text-neutral-700 mb-1">No documents yet</h4>
        <p className="text-sm text-neutral-500 max-w-sm mx-auto">Upload your first brand document above and the AI will start learning your voice, values, and style.</p>
      </div>
    )
  }

  return (
    <>
      <div className="bg-white/60 backdrop-blur-sm rounded-2xl border border-white/80 p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-neutral-900">Your Documents <span className="ml-2 text-sm font-normal text-neutral-400">({documents.length})</span></h3>
          <button onClick={onRefresh} className="flex items-center gap-1.5 text-sm text-neutral-500 hover:text-a47-red transition-colors"><RefreshCw className="w-3.5 h-3.5" />Refresh</button>
        </div>

        <div className="space-y-2.5">
          {documents.map((doc) => {
            const fileConfig = FILE_ICONS[doc.file_type] || FILE_ICONS.url
            const statusConfig = STATUS_CONFIG[doc.status] || STATUS_CONFIG.pending
            const Icon = fileConfig.icon
            const isDeleting = deleting === doc.id
            const hasYouTubeAnalysis = doc.file_type === 'youtube' && doc.status === 'completed' && doc.metadata?.youtube_analysis
            return (
              <div key={doc.id} className="flex items-center gap-4 p-4 rounded-xl border border-neutral-100 bg-white/80 hover:border-neutral-200 transition-all group">
                <div className={`w-10 h-10 rounded-lg ${fileConfig.bg} flex items-center justify-center shrink-0`}><Icon className={`w-5 h-5 ${fileConfig.color}`} /></div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-neutral-900 truncate">{doc.file_name}</p>
                  <div className="flex items-center gap-3 text-xs text-neutral-400 mt-1">
                    <span className="uppercase">{doc.file_type}</span>
                    {doc.file_size ? <span>{formatFileSize(doc.file_size)}</span> : null}
                    {doc.chunk_count > 0 && <span>{doc.chunk_count} chunks</span>}
                    <span>{formatDate(doc.created_at)}</span>
                  </div>
                  {doc.error_message && <p className="text-xs text-red-600 mt-1 truncate">{doc.error_message}</p>}
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-medium shrink-0 ${statusConfig.color}`}>
                  {doc.status === 'processing' && <Loader2 className="inline w-3 h-3 mr-1 animate-spin" />}
                  {statusConfig.label}
                </span>
                {hasYouTubeAnalysis && (
                  <button
                    onClick={() => handleViewAnalysis(doc)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-a47-red bg-a47-red/5 rounded-lg hover:bg-a47-red/10 transition-colors shrink-0"
                    title="View analysis"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    View Analysis
                  </button>
                )}
                {(doc.status === 'pending' || doc.status === 'failed') && (
                  <button onClick={() => handleRetry(doc.id)} disabled={retrying === doc.id} className="p-2 text-neutral-400 hover:text-a47-red transition-colors shrink-0 disabled:opacity-50" title="Retry processing">
                    {retrying === doc.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                  </button>
                )}
                <button onClick={() => handleDelete(doc.id)} disabled={isDeleting} className="p-2 text-neutral-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all shrink-0 disabled:opacity-50" title="Remove document">
                  {isDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                </button>
              </div>
            )
          })}
        </div>
      </div>

      {viewingAnalysis && (
        <YouTubeAnalysisView
          analysis={viewingAnalysis}
          onClose={() => setViewingAnalysis(null)}
        />
      )}
    </>
  )
}
