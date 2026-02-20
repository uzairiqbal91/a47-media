'use client'

export type ProcessingStage = 'queued' | 'scraping' | 'deep_research' | 'summarizing' | 'saving' | 'done' | 'failed'

export interface ProcessingArticle {
  url: string
  title: string
  stage: ProcessingStage
  error?: string
  newsId?: string
}

interface ProcessingOverlayProps {
  articles: ProcessingArticle[]
  onCancel: () => void
  onComplete: () => void
  isAllDone: boolean
}

const STAGE_LABELS: Record<ProcessingStage, string> = {
  queued: 'Queued',
  scraping: 'Scraping images...',
  deep_research: 'Deep research...',
  summarizing: 'Summarizing...',
  saving: 'Saving article...',
  done: 'Complete',
  failed: 'Failed',
}

export function ProcessingOverlay({
  articles,
  onCancel,
  onComplete,
  isAllDone,
}: ProcessingOverlayProps) {
  const completed = articles.filter(a => a.stage === 'done').length
  const failed = articles.filter(a => a.stage === 'failed').length
  const total = articles.length
  const progressPercent = total > 0 ? Math.round(((completed + failed) / total) * 100) : 0

  return (
    <div className="bg-white/80 backdrop-blur-xl rounded-2xl border border-white/80 p-6 shadow-xl">
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div>
          <h4 className="text-lg font-bold text-neutral-900">Processing Articles</h4>
          <p className="text-sm text-neutral-500 mt-0.5">
            {completed} of {total} complete{failed > 0 ? ` · ${failed} failed` : ''}
          </p>
        </div>

        {!isAllDone && (
          <button
            onClick={onCancel}
            className="text-sm text-neutral-500 hover:text-neutral-700 transition-colors"
          >
            Cancel
          </button>
        )}
      </div>

      {/* Progress bar */}
      <div className="w-full h-2 bg-neutral-100 rounded-full mb-6 overflow-hidden">
        <div
          className="h-full bg-primary rounded-full transition-all duration-500 ease-out"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Article list */}
      <div className="space-y-3">
        {articles.map((article, i) => (
          <div
            key={article.url}
            className={`
              flex items-center gap-3 p-3 rounded-xl transition-colors
              ${article.stage === 'done' ? 'bg-emerald-50/50' : ''}
              ${article.stage === 'failed' ? 'bg-red-50/50' : ''}
              ${article.stage !== 'done' && article.stage !== 'failed' && article.stage !== 'queued' ? 'bg-primary/5' : ''}
            `}
          >
            {/* Status icon */}
            <div className="flex-shrink-0">
              {article.stage === 'done' && (
                <div className="w-6 h-6 rounded-full bg-emerald-500 flex items-center justify-center">
                  <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              )}
              {article.stage === 'failed' && (
                <div className="w-6 h-6 rounded-full bg-red-500 flex items-center justify-center">
                  <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </div>
              )}
              {article.stage === 'queued' && (
                <div className="w-6 h-6 rounded-full bg-neutral-200 flex items-center justify-center">
                  <span className="text-xs font-bold text-neutral-500">{i + 1}</span>
                </div>
              )}
              {article.stage !== 'done' && article.stage !== 'failed' && article.stage !== 'queued' && (
                <div className="w-6 h-6 flex items-center justify-center">
                  <svg className="w-5 h-5 text-primary animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                </div>
              )}
            </div>

            {/* Article info */}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-neutral-900 truncate">{article.title}</p>
              <p className={`text-xs mt-0.5 ${
                article.stage === 'failed' ? 'text-red-600' :
                article.stage === 'done' ? 'text-emerald-600' :
                'text-neutral-500'
              }`}>
                {article.stage === 'failed' && article.error
                  ? article.error
                  : STAGE_LABELS[article.stage]
                }
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Complete action */}
      {isAllDone && completed > 0 && (
        <button
          onClick={onComplete}
          className="mt-6 w-full flex items-center justify-center gap-2 px-6 py-3 bg-primary text-white font-semibold rounded-xl hover:bg-primary/90 transition-colors"
        >
          Continue with Article
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>
      )}

      {isAllDone && completed === 0 && (
        <div className="mt-6 text-center">
          <p className="text-sm text-red-600 mb-3">All articles failed to process.</p>
          <button
            onClick={onCancel}
            className="text-sm font-medium text-primary hover:underline"
          >
            Try a different search
          </button>
        </div>
      )}
    </div>
  )
}
