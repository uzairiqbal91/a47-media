'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { DocumentUploadZone } from '@/components/rag/DocumentUploadZone'
import { DocumentLibrary } from '@/components/rag/DocumentLibrary'
import { BrandNewsDiscovery } from '@/components/rag/BrandNewsDiscovery'
import { BrandSynthesisPanel } from '@/components/rag/BrandSynthesisPanel'
import { VectorStorageViewer } from '@/components/rag/VectorStorageViewer'
import {
  BookOpen,
  Database,
  Layers,
} from 'lucide-react'
import type { BrandDocument } from '@/types/brand-rag'

export default function BrandRAGPage() {
  const [documents, setDocuments] = useState<BrandDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [vectorRefreshKey, setVectorRefreshKey] = useState(0)
  const abortRef = useRef<AbortController | null>(null)

  const fetchDocuments = useCallback(async () => {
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
    // Poll every 3s while documents are processing for snappy status updates
    const interval = setInterval(fetchDocuments, 3000)
    return () => clearInterval(interval)
  }, [documents, fetchDocuments])

  const handleUploadComplete = (doc?: { id: string; file_name: string; file_type: string; status: string }) => {
    if (doc) {
      // Instantly add the document to the list so user sees it immediately
      setDocuments(prev => {
        if (prev.some(d => d.id === doc.id)) return prev
        return [{
          id: doc.id,
          user_id: '',
          file_name: doc.file_name,
          file_type: (doc.file_type || 'pdf') as BrandDocument['file_type'],
          file_size: null,
          storage_path: null,
          source_url: null,
          status: (doc.status || 'processing') as BrandDocument['status'],
          error_message: null,
          chunk_count: 0,
          metadata: {},
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }, ...prev]
      })
    }
    // Background refresh to get full data from server
    fetchDocuments()
    setTimeout(() => {
      fetchDocuments()
      setVectorRefreshKey(k => k + 1)
    }, 2000)
  }

  const handleDocumentChange = () => {
    fetchDocuments()
    setVectorRefreshKey(k => k + 1)
  }

  const completedDocs = documents.filter(d => d.status === 'completed')
  const totalChunks = completedDocs.reduce((sum, d) => sum + (d.chunk_count || 0), 0)

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <div>
          <h1 className="text-3xl font-bold text-foreground mb-2">Brand Knowledge</h1>
          <p className="text-muted-foreground leading-relaxed">
            Teach the AI about your brand. Upload documents, articles, or videos and
            the system learns your voice, values, and story — so every piece of
            content feels authentically yours.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
        <StatCard icon={<BookOpen className="w-5 h-5 text-muted-foreground" />} label="Documents" value={documents.length} />
        <StatCard icon={<Database className="w-5 h-5 text-emerald-500" />} label="Indexed" value={completedDocs.length} accent="emerald" />
        <StatCard icon={<Layers className="w-5 h-5 text-primary" />} label="Insights Learned" value={totalChunks} accent="brand" />
      </div>

      <div className="mb-8">
        <DocumentUploadZone onUploadComplete={handleUploadComplete} />
      </div>

      <div className="mb-8">
        {loading ? (
          <div className="bg-card rounded-2xl border p-12 text-center">
            <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">Loading your documents...</p>
          </div>
        ) : (
          <DocumentLibrary documents={documents} onRefresh={handleDocumentChange} />
        )}
      </div>

      <div className="mb-8">
        <BrandSynthesisPanel hasDocuments={completedDocs.length > 0} />
      </div>

      {completedDocs.length > 0 && (
        <>
          <div className="mb-8">
            <BrandNewsDiscovery />
          </div>
          <div className="mt-8">
            <VectorStorageViewer refreshKey={vectorRefreshKey} />
          </div>
        </>
      )}
    </div>
  )
}

function StatCard({ icon, label, value, accent }: {
  icon: React.ReactNode; label: string; value: string | number; accent?: 'emerald' | 'brand'
}) {
  const valueColor = accent === 'emerald' ? 'text-emerald-600' : accent === 'brand' ? 'text-primary' : 'text-foreground'
  return (
    <div className="bg-card rounded-2xl border p-5">
      <div className="flex items-center gap-2 mb-2">{icon}<p className="text-sm text-muted-foreground">{label}</p></div>
      <p className={`text-2xl font-bold ${valueColor}`}>{value}</p>
    </div>
  )
}
