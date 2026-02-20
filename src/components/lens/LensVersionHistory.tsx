'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils/cn'

interface LensVersion {
  id: string
  version_number: number
  is_current: boolean
  is_definitive?: boolean
  json_payload: any
  created_at: string
}

interface LensVersionHistoryProps {
  versions: LensVersion[]
  lensId: string
}

export function LensVersionHistory({ versions, lensId }: LensVersionHistoryProps) {
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)

  const selectedVersion = versions.find(v => v.id === selectedVersionId)

  return (
    <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden">
      <div className="bg-white/60 border-b border-neutral-200 px-6 py-4">
        <h2 className="text-lg font-bold text-neutral-900">Version History</h2>
      </div>

      <div className="p-6">
        {/* Version Timeline */}
        <div className="space-y-3 mb-6">
          {versions.map((version, index) => (
            <button
              key={version.id}
              onClick={() => setSelectedVersionId(
                selectedVersionId === version.id ? null : version.id
              )}
              className={cn(
                'w-full text-left p-4 rounded-xl border-2 transition-all',
                selectedVersionId === version.id
                  ? 'border-primary bg-primary/5'
                  : 'border-neutral-200 hover:border-neutral-300 bg-white/60'
              )}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  {/* Version Number Badge */}
                  <div className={cn(
                    'w-10 h-10 rounded-full flex items-center justify-center font-bold',
                    version.is_current
                      ? 'bg-primary text-white'
                      : 'bg-neutral-100 text-neutral-600'
                  )}>
                    {version.version_number}
                  </div>

                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-neutral-900">
                        Version {version.version_number}
                      </span>
                      {version.is_current && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-600">
                          Current
                        </span>
                      )}
                      {index === 0 && !version.is_current && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-blue-50 text-blue-600">
                          Latest
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-neutral-500 mt-1">
                      {new Date(version.created_at).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </p>
                  </div>
                </div>

                {/* Expand Icon */}
                <svg
                  className={cn(
                    'w-5 h-5 text-neutral-400 transition-transform',
                    selectedVersionId === version.id && 'rotate-180'
                  )}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </div>

              {/* Expanded Content */}
              {selectedVersionId === version.id && (
                <div className="mt-4 pt-4 border-t border-neutral-200">
                  <div className="prose prose-sm prose-neutral max-w-none">
                    {version.json_payload ? (
                      <div className="whitespace-pre-wrap font-mono text-xs bg-neutral-50 rounded-lg p-4 border border-neutral-200 max-h-96 overflow-y-auto">
                        {JSON.stringify(version.json_payload, null, 2)}
                      </div>
                    ) : (
                      <p className="text-neutral-500 text-sm italic">No content available</p>
                    )}
                  </div>
                </div>
              )}
            </button>
          ))}
        </div>

        {/* Empty State */}
        {versions.length === 0 && (
          <div className="text-center py-12">
            <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <p className="text-neutral-600">No version history available</p>
          </div>
        )}
      </div>
    </div>
  )
}
