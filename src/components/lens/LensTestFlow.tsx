'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { getAllTestArticles, type TestArticle } from '@/lib/lens/test-articles'
import type { LensData } from './StructuredLensEditor'

interface LensTestFlowProps {
  lensData: LensData
  onApprove?: () => void
  onReject?: () => void
  onTransformComplete?: (snippet: string) => void
  showActions?: boolean
}

export function LensTestFlow({
  lensData,
  onApprove,
  onReject,
  onTransformComplete,
  showActions = true,
}: LensTestFlowProps) {
  const [selectedArticle, setSelectedArticle] = useState<TestArticle | null>(null)
  const [isTransforming, setIsTransforming] = useState(false)
  const [transformedContent, setTransformedContent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showComparison, setShowComparison] = useState(false)

  const testArticles = getAllTestArticles()

  const handleGenerateTest = async () => {
    if (!selectedArticle) return

    setIsTransforming(true)
    setError(null)
    setTransformedContent(null)

    try {
      const response = await fetch('/api/lens/test-transform', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lensData,
          testArticleId: selectedArticle.id,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to transform article')
      }

      const data = await response.json()
      const fullContent = data.transformed.content
      setTransformedContent(fullContent)
      setShowComparison(true)

      // Send a 60-word snippet to parent for card flip preview
      if (onTransformComplete && fullContent) {
        const words = fullContent.split(/\s+/)
        const snippet = words.length > 60
          ? words.slice(0, 60).join(' ') + '...'
          : fullContent
        onTransformComplete(snippet)
      }
    } catch (err: any) {
      console.error('Test transformation error:', err)
      setError(err.message || 'Failed to transform article. Please try again.')
    } finally {
      setIsTransforming(false)
    }
  }

  const handleRegenerate = () => {
    setTransformedContent(null)
    setShowComparison(false)
    setSelectedArticle(null)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h3 className="text-lg font-bold text-foreground mb-2">
          Test Your Lens
        </h3>
        <p className="text-muted-foreground">
          See how your lens transforms a neutral article into your voice. Choose a test article that's closest to your niche.
        </p>
      </div>

      {/* Error Message */}
      {error && (
        <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-4">
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {/* Step 1: Select Test Article */}
      {!showComparison && (
        <div className="space-y-4">
          <h4 className="text-sm font-semibold text-foreground">
            Step 1: Choose a Test Article
          </h4>
          <div className="grid grid-cols-1 gap-4">
            {testArticles.map((article) => (
              <button
                key={article.id}
                onClick={() => setSelectedArticle(article)}
                className={`
                  text-left p-5 rounded-xl border-2 transition-all
                  ${selectedArticle?.id === article.id
                    ? 'border-primary bg-primary/5 shadow-lg'
                    : 'border hover:border-foreground/20 bg-muted/50'
                  }
                `}
              >
                <div className="flex items-start justify-between mb-2">
                  <span className="inline-flex items-center px-2 py-1 rounded text-xs font-semibold bg-primary/10 text-primary">
                    {article.category}
                  </span>
                  <span className="text-xs text-muted-foreground">{article.wordCount} words</span>
                </div>
                <h5 className="font-bold text-foreground mb-2">{article.title}</h5>
                <p className="text-sm text-muted-foreground">{article.summary}</p>

                {selectedArticle?.id === article.id && (
                  <div className="mt-3 pt-3 border-t border-primary/20 flex items-center gap-2 text-primary">
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                    <span className="text-sm font-semibold">Selected</span>
                  </div>
                )}
              </button>
            ))}
          </div>

          {/* Generate Button */}
          <Button
            variant="default"
            size="lg"
            onClick={handleGenerateTest}
            disabled={!selectedArticle || isTransforming}
            className="w-full"
          >
            {isTransforming ? (
              <>
                <svg className="animate-spin h-5 w-5" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                Transforming article with your lens...
              </>
            ) : (
              <>
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                Generate Test Article
              </>
            )}
          </Button>
        </div>
      )}

      {/* Step 2: Review Comparison */}
      {showComparison && selectedArticle && transformedContent && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-foreground">
              Step 2: Review the Transformation
            </h4>
            <button
              onClick={handleRegenerate}
              className="text-sm text-primary hover:text-primary/80 font-semibold transition-colors"
            >
              Try Different Article
            </button>
          </div>

          {/* Side-by-Side Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Original */}
            <div className="bg-muted/50 rounded-xl border p-6">
              <div className="flex items-center gap-2 mb-4">
                <div className="w-2 h-2 rounded-full bg-muted-foreground/60" />
                <h5 className="text-sm font-bold text-foreground uppercase tracking-wide">
                  Original (Neutral)
                </h5>
              </div>
              <h6 className="font-bold text-foreground mb-3">{selectedArticle.title}</h6>
              <div className="prose prose-sm prose-neutral max-w-none">
                <div className="text-foreground leading-relaxed whitespace-pre-wrap">
                  {selectedArticle.neutralContent}
                </div>
              </div>
            </div>

            {/* Transformed */}
            <div className="bg-primary/5 rounded-xl border-2 border-primary p-6">
              <div className="flex items-center gap-2 mb-4">
                <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
                <h5 className="text-sm font-bold text-primary uppercase tracking-wide">
                  Your Voice
                </h5>
              </div>
              <div className="prose prose-sm prose-neutral max-w-none">
                <div className="text-foreground leading-relaxed whitespace-pre-wrap">
                  {transformedContent}
                </div>
              </div>
            </div>
          </div>

          {/* Actions */}
          {showActions && onApprove && onReject && (
            <div className="bg-muted/50 rounded-xl border p-6">
              <p className="text-sm text-foreground mb-4">
                Does the transformed article sound like you? If yes, save this lens. If not, you can go back and refine it.
              </p>
              <div className="flex items-center gap-3">
                <Button
                  variant="default"
                  size="lg"
                  onClick={onApprove}
                  className="flex-1"
                >
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                  Sounds Like Me - Save Lens
                </Button>
                <Button
                  variant="ghost"
                  size="lg"
                  onClick={onReject}
                  className="flex-1"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  Refine Lens
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
