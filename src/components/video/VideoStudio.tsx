'use client'

import { useState, useCallback } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { VideoCreateTab } from './VideoCreateTab'
import { VideoLibraryGrid } from './VideoLibraryGrid'
import { VideoWizardModal } from './VideoWizardModal'
import type { VideoRecord } from '@/types/video'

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

interface VideoStudioProps {
  articles: Article[]
  videos: VideoRecord[]
}

export function VideoStudio({ articles, videos }: VideoStudioProps) {
  const searchParams = useSearchParams()
  const router = useRouter()
  const initialTab = searchParams.get('tab') === 'library' ? 'library' : 'create'

  const [activeTab, setActiveTab] = useState(initialTab)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null)

  const selectedArticle = articles.find((a) => String(a.news_id) === selectedArticleId)

  const handleGenerateVideo = (articleId: string) => {
    setSelectedArticleId(articleId)
    setWizardOpen(true)
  }

  const handleCloseWizard = () => {
    setWizardOpen(false)
    setSelectedArticleId(null)
  }

  const handleVideoSaved = useCallback(() => {
    router.refresh()
    setActiveTab('library')
  }, [router])

  const handleDeleteVideo = useCallback(async (id: string) => {
    const res = await fetch('/api/videos', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    if (res.ok) router.refresh()
  }, [router])

  return (
    <>
      {/* Header */}
      <div>
        <h1 className="text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-1">
          Video Studio
        </h1>
        <p className="text-sm text-muted-foreground">
          Create AI avatar videos from your news articles
        </p>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-2 w-full max-w-sm">
          <TabsTrigger
            value="create"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Create
          </TabsTrigger>
          <TabsTrigger
            value="library"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            My Videos
            <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-[10px]">
              {videos.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="create">
          <VideoCreateTab
            articles={articles}
            onGenerateVideo={handleGenerateVideo}
          />
        </TabsContent>

        <TabsContent value="library">
          <VideoLibraryGrid videos={videos} onDelete={handleDeleteVideo} />
        </TabsContent>
      </Tabs>

      {/* Wizard Modal */}
      <VideoWizardModal
        open={wizardOpen}
        onClose={handleCloseWizard}
        articleId={selectedArticleId}
        articleTitle={selectedArticle?.title || ''}
        articleSummary={selectedArticle?.summary || ''}
        articleImage={selectedArticle?.image_scrape_url || ''}
        onVideoSaved={handleVideoSaved}
      />
    </>
  )
}
