'use client'

import { useState, useMemo } from 'react'
import { cn } from '@/lib/utils/cn'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

interface ArticleTabsProps {
  article: {
    summary?: string | null
    news_origin?: string | null
    trending_velocity?: string | null
    deep_research_article?: string | null
  }
}

type TabType = 'context' | 'research'

export function ArticleTabs({ article }: ArticleTabsProps) {
  const [activeTab, setActiveTab] = useState<TabType>('context')

  const tabs = [
    {
      id: 'context' as TabType,
      label: 'Context & Sources',
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      ),
    },
    {
      id: 'research' as TabType,
      label: 'Article Research',
      icon: (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
    },
  ]

  // Extract verified sources section from deep_research_article
  const verifiedSources = useMemo(() => {
    if (!article.deep_research_article) return null

    // Find content under "Verified Sources" or similar heading
    const match = article.deep_research_article.match(/##?\s*Verified\s+(Sources|Resources)[^\n]*\n([\s\S]*?)(?=\n##|$)/i)
    return match ? match[2].trim() : null
  }, [article.deep_research_article])

  // Check if news_origin is a URL
  const isUrl = (str: string | null): boolean => {
    if (!str) return false
    try {
      new URL(str)
      return true
    } catch {
      return false
    }
  }

  // Custom markdown components for better formatting
  const MarkdownComponents = {
    // Headings with better visual separation
    h1: ({ children, ...props }: any) => (
      <h1 className="text-3xl font-bold text-neutral-900 mt-8 mb-4 pb-3 border-b-2 border-primary/20" {...props}>
        {children}
      </h1>
    ),
    h2: ({ children, ...props }: any) => (
      <h2 className="text-2xl font-bold text-neutral-900 mt-8 mb-4 pb-2 border-b border-neutral-200" {...props}>
        {children}
      </h2>
    ),
    h3: ({ children, ...props }: any) => (
      <h3 className="text-xl font-bold text-neutral-900 mt-6 mb-3" {...props}>
        {children}
      </h3>
    ),
    h4: ({ children, ...props }: any) => (
      <h4 className="text-lg font-bold text-neutral-900 mt-4 mb-2" {...props}>
        {children}
      </h4>
    ),

    // Blockquotes as callout boxes
    blockquote: ({ children, ...props }: any) => (
      <div className="my-6 bg-primary/5 border-l-4 border-primary rounded-r-xl p-6 shadow-sm" {...props}>
        <div className="flex gap-3">
          <svg className="w-6 h-6 text-primary flex-shrink-0 mt-1" fill="currentColor" viewBox="0 0 24 24">
            <path d="M14.017 21v-7.391c0-5.704 3.731-9.57 8.983-10.609l.995 2.151c-2.432.917-3.995 3.638-3.995 5.849h4v10h-9.983zm-14.017 0v-7.391c0-5.704 3.748-9.57 9-10.609l.996 2.151c-2.433.917-3.996 3.638-3.996 5.849h3.983v10h-9.983z" />
          </svg>
          <div className="prose-blockquote:border-none prose-blockquote:pl-0 prose-blockquote:not-italic">
            {children}
          </div>
        </div>
      </div>
    ),

    // Paragraphs that detect statistics/numbers and highlight them
    p: ({ children, ...props }: any) => {
      const text = children?.toString() || ''
      // Check if paragraph contains statistics (numbers with %, $, or significant digits)
      const hasStats = /\d{1,3}(,\d{3})*(\.\d+)?%|\$\d|^\d+\s*(million|billion|thousand)/i.test(text)

      if (hasStats && text.length < 200) {
        return (
          <div className="my-4 bg-amber-50 border-l-4 border-amber-500 rounded-r-xl p-4 shadow-sm">
            <p className="text-neutral-800 font-semibold flex items-start gap-2" {...props}>
              <svg className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
              <span>{children}</span>
            </p>
          </div>
        )
      }

      return <p className="mb-4 leading-relaxed" {...props}>{children}</p>
    },

    // Lists with better spacing
    ul: ({ children, ...props }: any) => (
      <ul className="my-4 space-y-2 ml-6" {...props}>{children}</ul>
    ),
    ol: ({ children, ...props }: any) => (
      <ol className="my-4 space-y-2 ml-6" {...props}>{children}</ol>
    ),
    li: ({ children, ...props }: any) => (
      <li className="leading-relaxed" {...props}>{children}</li>
    ),

    // Code blocks
    code: ({ inline, children, ...props }: any) => {
      if (inline) {
        return (
          <code className="bg-primary/10 text-primary px-1.5 py-0.5 rounded text-sm font-mono" {...props}>
            {children}
          </code>
        )
      }
      return (
        <code className="block bg-neutral-900 text-neutral-100 p-4 rounded-xl my-4 overflow-x-auto" {...props}>
          {children}
        </code>
      )
    },

    // Links
    a: ({ children, ...props }: any) => (
      <a className="text-primary hover:text-primary/80 underline font-medium transition-colors" target="_blank" rel="noopener noreferrer" {...props}>
        {children}
      </a>
    ),

    // Strong/bold text
    strong: ({ children, ...props }: any) => (
      <strong className="font-bold text-neutral-900" {...props}>{children}</strong>
    ),
  }

  return (
    <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden">
      {/* Tab Headers */}
      <div className="flex border-b border-neutral-200 bg-white/60">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'flex-1 px-6 py-4 text-sm font-semibold transition-all flex items-center justify-center gap-2',
              activeTab === tab.id
                ? 'text-primary border-b-2 border-primary bg-primary/5'
                : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50'
            )}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="p-8">
        {activeTab === 'context' && (
          <div className="space-y-6">
            {/* Summary Card */}
            {article.summary && (
              <div className="bg-white/60 rounded-xl border border-neutral-200 p-6">
                <h3 className="text-lg font-bold text-neutral-900 mb-4 flex items-center gap-2">
                  <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  Summary
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed">
                    {article.summary}
                  </p>
                </div>
              </div>
            )}

            {/* News Origin Card */}
            {article.news_origin && (
              <div className="bg-white/60 rounded-xl border border-neutral-200 p-6">
                <h3 className="text-lg font-bold text-neutral-900 mb-4 flex items-center gap-2">
                  <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                  </svg>
                  First Reported By
                </h3>
                <div className="flex items-start gap-3">
                  <div className="flex-1">
                    {isUrl(article.news_origin) ? (
                      <a
                        href={article.news_origin}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:text-primary/80 transition-colors font-medium flex items-center gap-2 group"
                      >
                        <span>{article.news_origin}</span>
                        <svg className="w-4 h-4 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                      </a>
                    ) : (
                      <p className="text-neutral-700 leading-relaxed">
                        {article.news_origin}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Additional Verification Sources */}
            {verifiedSources && (
              <div className="bg-white/60 rounded-xl border border-neutral-200 p-6">
                <h3 className="text-lg font-bold text-neutral-900 mb-4 flex items-center gap-2">
                  <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                  </svg>
                  Additional Verification Sources
                </h3>
                <div className="prose prose-neutral max-w-none prose-p:text-neutral-700 prose-p:leading-relaxed prose-a:text-primary prose-a:hover:text-primary/80 prose-ul:text-neutral-700 prose-li:text-neutral-700">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {verifiedSources}
                  </ReactMarkdown>
                </div>
              </div>
            )}

            {/* Trending Velocity Card */}
            {article.trending_velocity && (
              <div className="bg-white/60 rounded-xl border border-neutral-200 p-6">
                <h3 className="text-lg font-bold text-neutral-900 mb-4 flex items-center gap-2">
                  <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                  </svg>
                  Trending Velocity
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed">
                    {article.trending_velocity}
                  </p>
                </div>
              </div>
            )}

            {/* Empty State */}
            {!article.summary && !article.news_origin && !article.trending_velocity && !verifiedSources && (
              <div className="text-center py-12">
                <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <p className="text-neutral-600">No context or sources available for this article</p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'research' && (
          <div className="space-y-6">
            {/* Deep Research Article with Enhanced Markdown Rendering */}
            {article.deep_research_article && (
              <div className="bg-white/60 rounded-xl border border-neutral-200 p-8">
                <div className="prose prose-neutral max-w-none text-neutral-700">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={MarkdownComponents}
                  >
                    {article.deep_research_article}
                  </ReactMarkdown>
                </div>
              </div>
            )}

            {/* Empty State */}
            {!article.deep_research_article && (
              <div className="text-center py-12">
                <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <p className="text-neutral-600">No research data available for this article</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
