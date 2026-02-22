'use client'

import { useState, useMemo } from 'react'
import Image from 'next/image'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Search, ChevronDown, Calendar, Video, Frown } from 'lucide-react'

const ITEMS_PER_PAGE = 9

interface Article {
  news_id: number
  title: string
  summary: string | null
  category: string | null
  date: string | null
  created_at: string
  trending_velocity: string | null
  image_scrape_url: string | null
  'Geo region': string | null
  source_type: string | null
  publisher_id: string | null
}

interface VideoCreateTabProps {
  articles: Article[]
  onGenerateVideo: (articleId: string) => void
}

export function VideoCreateTab({ articles, onGenerateVideo }: VideoCreateTabProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(ITEMS_PER_PAGE)

  const filteredArticles = useMemo(() => {
    if (!searchQuery) return articles
    const q = searchQuery.toLowerCase()
    return articles.filter(
      (a) =>
        a.title?.toLowerCase().includes(q) ||
        a.summary?.toLowerCase().includes(q) ||
        a.category?.toLowerCase().includes(q)
    )
  }, [articles, searchQuery])

  const visibleArticles = filteredArticles.slice(0, visibleCount)
  const hasMore = visibleCount < filteredArticles.length

  return (
    <div className="space-y-5">
      {/* Search */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setVisibleCount(ITEMS_PER_PAGE)
            }}
            placeholder="Search articles..."
            className="pl-9"
          />
        </div>
        <p className="text-xs text-muted-foreground whitespace-nowrap">
          <span className="font-semibold text-foreground">{filteredArticles.length}</span> articles
        </p>
      </div>

      {/* Article Grid */}
      {filteredArticles.length === 0 ? (
        <div className="py-16 text-center">
          <Frown className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
          <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
            No articles found
          </h3>
          <p className="text-sm text-muted-foreground">
            {searchQuery ? 'Try a different search term' : 'No articles available yet'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {visibleArticles.map((article) => (
              <div
                key={article.news_id}
                className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-300"
              >
                {/* Hero Image */}
                <div className="relative aspect-[16/9] bg-muted overflow-hidden">
                  {article.image_scrape_url ? (
                    <Image
                      src={article.image_scrape_url}
                      alt=""
                      fill
                      className="object-cover group-hover:scale-105 transition-transform duration-700"
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Calendar className="w-8 h-8 text-muted-foreground/40" />
                    </div>
                  )}
                  {article.category && (
                    <div className="absolute top-2 left-2">
                      <Badge
                        variant="secondary"
                        className="bg-card/90 backdrop-blur-sm text-foreground text-[10px] font-semibold rounded-[16px]"
                      >
                        {article.category}
                      </Badge>
                    </div>
                  )}
                </div>

                {/* Card Body */}
                <div className="flex-1 p-4 flex flex-col gap-2">
                  <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-lg leading-tight line-clamp-2 group-hover:text-primary transition-colors">
                    {article.title}
                  </h3>
                  {article.summary && (
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {article.summary}
                    </p>
                  )}
                </div>

                {/* Card Footer */}
                <div className="px-4 py-3 bg-muted/50 border-t flex items-center justify-between">
                  <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </span>
                  <Button
                    size="sm"
                    className="gap-1.5 h-7 text-xs bg-primary hover:bg-primary/85"
                    onClick={() => onGenerateVideo(String(article.news_id))}
                  >
                    <Video className="w-3 h-3" />
                    Generate Video
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {hasMore && (
            <div className="flex justify-center py-4">
              <Button
                variant="outline"
                onClick={() => setVisibleCount((prev) => prev + ITEMS_PER_PAGE)}
                className="gap-2"
              >
                Load More
                <ChevronDown className="w-4 h-4" />
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
