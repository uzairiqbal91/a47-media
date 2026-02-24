'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { DocumentUploadZone } from '@/components/rag/DocumentUploadZone'
import { DocumentLibrary } from '@/components/rag/DocumentLibrary'
import { BrandNewsDiscovery } from '@/components/rag/BrandNewsDiscovery'
import { RAGQueryPanel } from '@/components/rag/RAGQueryPanel'
import {
  BookOpen,
  Database,
  Layers,
  Cpu,
} from 'lucide-react'
import type { BrandDocument } from '@/types/brand-rag'

export default function BrandRAGPage() {
  const [documents, setDocuments] = useState<BrandDocument[]>([])
  const [loading, setLoading] = useState(true)
  const abortRef = useRef<AbortController | null>(null)

  const fetchDocuments = useCallback(async () => {
    // Cancel any in-flight request
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch('/api/rag/documents', { signal: controller.signal })
      const data = await res.json()
      if (data.success) {
        setDocuments(data.documents)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      console.error('Failed to fetch documents:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchDocuments()
    return () => { abortRef.current?.abort() }
  }, [fetchDocuments])

  useEffect(() => {
    const hasProcessing = documents.some(d => d.status === 'processing' || d.status === 'pending')
    if (!hasProcessing) return
    const interval = setInterval(fetchDocuments, 5000)
    return () => clearInterval(interval)
  }, [documents, fetchDocuments])

  const handleUploadComplete = () => {
    fetchDocuments()
    setTimeout(fetchDocuments, 3000)
  }

  const completedDocs = documents.filter(d => d.status === 'completed')
  const totalChunks = completedDocs.reduce((sum, d) => sum + (d.chunk_count || 0), 0)

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">Brand Knowledge</h1>
        <p className="text-neutral-500 leading-relaxed">
          Teach the AI about your brand. Upload documents, articles, or videos and
          the system learns your voice, values, and story — so every piece of
          content feels authentically yours.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
        <StatCard icon={<BookOpen className="w-5 h-5 text-neutral-400" />} label="Documents" value={documents.length} />
        <StatCard icon={<Database className="w-5 h-5 text-emerald-500" />} label="Indexed" value={completedDocs.length} accent="emerald" />
        <StatCard icon={<Layers className="w-5 h-5 text-a47-red" />} label="Knowledge Chunks" value={totalChunks} accent="brand" />
        {/* <StatCard icon={<Cpu className="w-5 h-5 text-neutral-400" />} label="Embedding Model" value="text-embedding-3-small" subtitle="1536 dims" small /> */}
      </div>

      <div className="mb-8">
        <DocumentUploadZone onUploadComplete={handleUploadComplete} />
      </div>

      <div className="mb-8">
        {loading ? (
          <div className="bg-white/60 backdrop-blur-sm rounded-2xl border border-white/80 p-12 text-center">
            <div className="w-8 h-8 border-2 border-a47-red border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-sm text-neutral-500">Loading your documents...</p>
          </div>
        ) : (
          <DocumentLibrary documents={documents} onRefresh={fetchDocuments} />
        )}
      </div>

      {completedDocs.length > 0 && (
        <div className="mb-8">
          <BrandNewsDiscovery />
        </div>
      )}

      {completedDocs.length > 0 && <RAGQueryPanel />}
    </div>
  )
}

function StatCard({ icon, label, value, subtitle, accent, small }: {
  icon: React.ReactNode; label: string; value: string | number; subtitle?: string; accent?: 'emerald' | 'brand'; small?: boolean
}) {
  const valueColor = accent === 'emerald' ? 'text-emerald-600' : accent === 'brand' ? 'text-a47-red' : 'text-neutral-900'
  return (
    <div className="bg-white/60 backdrop-blur-sm rounded-2xl border border-white/80 p-5">
      <div className="flex items-center gap-2 mb-2">{icon}<p className="text-sm text-neutral-500">{label}</p></div>
      {small ? (
        <><p className="text-sm font-semibold text-neutral-800 leading-snug">{value}</p>{subtitle && <p className="text-xs text-neutral-400 mt-0.5">{subtitle}</p>}</>
      ) : (
        <p className={`text-2xl font-bold ${valueColor}`}>{value}</p>
      )}
    </div>
  )
}
