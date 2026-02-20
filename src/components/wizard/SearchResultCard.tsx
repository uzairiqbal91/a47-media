'use client'

import { useState } from 'react'

interface SearchResult {
  title: string
  summary: string
  executive_summary: string
  url: string
  source_name: string
  published_date: string
  relevance_score: number
}

interface SearchResultCardProps {
  result: SearchResult
  isSelected: boolean
  onToggle: () => void
  isProcessing?: boolean
  processingStatus?: string
}

export function SearchResultCard({
  result,
  isSelected,
  onToggle,
  isProcessing,
  processingStatus,
}: SearchResultCardProps) {
  const [isExpanded, setIsExpanded] = useState(false)

  const truncatedUrl = result.url.length > 60
    ? result.url.substring(0, 57) + '...'
    : result.url

  const scoreColor = result.relevance_score >= 80
    ? 'bg-emerald-50 text-emerald-700'
    : result.relevance_score >= 60
    ? 'bg-amber-50 text-amber-700'
    : 'bg-neutral-50 text-neutral-600'

  const hasExecutiveSummary = result.executive_summary && result.executive_summary !== result.summary

  return (
    <div
      className={`
        relative rounded-xl border-2 p-5 transition-all
        ${isProcessing ? 'cursor-default opacity-80' : ''}
        ${isSelected
          ? 'border-primary bg-primary/5 shadow-md'
          : 'border-white/80 bg-white/60 backdrop-blur-sm hover:shadow-sm'
        }
      `}
    >
      <div className="flex items-start gap-4">
        {/* Checkbox — clicking this toggles selection */}
        <button
          type="button"
          onClick={isProcessing ? undefined : onToggle}
          disabled={isProcessing}
          className={`
            mt-0.5 flex-shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center transition-colors
            ${isProcessing ? 'cursor-default' : 'cursor-pointer hover:border-primary/60'}
            ${isSelected ? 'border-primary bg-primary' : 'border-neutral-300'}
          `}
        >
          {isSelected && (
            <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
            </svg>
          )}
        </button>

        {/* Card body — clicking this expands/collapses */}
        <div
          className={`flex-1 min-w-0 ${isProcessing ? '' : 'cursor-pointer'}`}
          onClick={isProcessing ? undefined : () => setIsExpanded(prev => !prev)}
        >
          {/* Title + expand indicator */}
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-sm font-bold text-neutral-900 mb-1 leading-snug">
              {result.title}
            </h4>
            {hasExecutiveSummary && !isProcessing && (
              <svg
                className={`w-4 h-4 flex-shrink-0 mt-0.5 text-neutral-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            )}
          </div>

          {/* Meta row */}
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="text-xs font-medium text-neutral-500">
              {result.source_name}
            </span>
            <span className="text-xs text-neutral-300">·</span>
            <span className="text-xs text-neutral-400">
              {result.published_date}
            </span>
            <span className={`ml-auto inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${scoreColor}`}>
              {result.relevance_score}%
            </span>
          </div>

          {/* Summary — always visible */}
          <p className="text-xs text-neutral-600 leading-relaxed mb-2">
            {result.summary}
          </p>

          {/* Executive summary — expanded only */}
          {isExpanded && hasExecutiveSummary && (
            <div className="border-t border-neutral-100 pt-2 mt-1 mb-2">
              <p className="text-xs text-neutral-700 leading-relaxed">
                {result.executive_summary}
              </p>
            </div>
          )}

          {/* URL — clickable */}
          <a
            href={result.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={e => e.stopPropagation()}
            className="text-xs text-neutral-400 hover:text-primary transition-colors truncate block"
          >
            {truncatedUrl}
          </a>
        </div>
      </div>

      {/* Processing status */}
      {isProcessing && processingStatus && (
        <div className="mt-3 ml-9 flex items-center gap-2 text-xs font-medium text-primary">
          <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          {processingStatus}
        </div>
      )}
    </div>
  )
}
