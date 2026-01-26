'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils/cn'

interface ArticleTabsProps {
  article: {
    context?: string | null
    sources?: any
    explainer?: string | null
    signal?: string | null
    news_origin?: string | null
    sonar_pro_check?: string | null
    grok_check?: string | null
    sonar_vs_grok?: string | null
    deep_research_article?: string | null
    podcast_text?: string | null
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

  // Parse sources if it's JSON
  const parsedSources = (() => {
    try {
      if (Array.isArray(article.sources)) return article.sources
      if (typeof article.sources === 'string') return JSON.parse(article.sources)
      return []
    } catch {
      return []
    }
  })()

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
                ? 'text-brand border-b-2 border-brand bg-brand/5'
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
            {/* Context Section */}
            {article.context && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" />
                  </svg>
                  Context
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.context}
                  </p>
                </div>
              </div>
            )}

            {/* Explainer Section */}
            {article.explainer && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                  </svg>
                  Explainer
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.explainer}
                  </p>
                </div>
              </div>
            )}

            {/* Signal Section */}
            {article.signal && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  Signal
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.signal}
                  </p>
                </div>
              </div>
            )}

            {/* Sources Section */}
            {parsedSources.length > 0 && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                  </svg>
                  Sources
                </h3>
                <div className="space-y-2">
                  {parsedSources.map((source: any, index: number) => (
                    <a
                      key={index}
                      href={source.url || source}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block p-3 rounded-xl bg-neutral-50 hover:bg-neutral-100 transition-colors group"
                    >
                      <div className="flex items-center gap-2">
                        <svg className="w-4 h-4 text-neutral-400 group-hover:text-brand transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                        <span className="text-sm text-neutral-700 group-hover:text-brand transition-colors truncate">
                          {source.title || source.name || source.url || source}
                        </span>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Origin */}
            {article.news_origin && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
                  </svg>
                  News Origin
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.news_origin}
                  </p>
                </div>
              </div>
            )}

            {/* Empty State */}
            {!article.context && !article.explainer && !article.signal && parsedSources.length === 0 && !article.news_origin && (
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
            {/* Deep Research Article */}
            {article.deep_research_article && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  Deep Research Article
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.deep_research_article}
                  </p>
                </div>
              </div>
            )}

            {/* Sonar Pro Check */}
            {article.sonar_pro_check && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  Sonar Pro Check
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.sonar_pro_check}
                  </p>
                </div>
              </div>
            )}

            {/* Grok Check */}
            {article.grok_check && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-blue-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  Grok Check
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.grok_check}
                  </p>
                </div>
              </div>
            )}

            {/* Sonar vs Grok Comparison */}
            {article.sonar_vs_grok && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                  </svg>
                  Sonar vs Grok Comparison
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.sonar_vs_grok}
                  </p>
                </div>
              </div>
            )}

            {/* Podcast Text */}
            {article.podcast_text && (
              <div>
                <h3 className="text-lg font-bold text-neutral-900 mb-3 flex items-center gap-2">
                  <svg className="w-5 h-5 text-purple-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                  </svg>
                  Podcast Text
                </h3>
                <div className="prose prose-neutral max-w-none">
                  <p className="text-neutral-700 leading-relaxed whitespace-pre-wrap">
                    {article.podcast_text}
                  </p>
                </div>
              </div>
            )}

            {/* Empty State */}
            {!article.deep_research_article && !article.sonar_pro_check && !article.grok_check && !article.sonar_vs_grok && !article.podcast_text && (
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
