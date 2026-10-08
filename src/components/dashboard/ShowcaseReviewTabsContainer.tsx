'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { ShowcaseStaffPromoteSection } from '@/components/dashboard/ShowcaseStaffPromoteSection'
import type { StaffCompletedGeneration } from '@/lib/dashboard/showcase-manual-promote'
import { tickShowcaseQueueAction } from '@/app/dashboard/showcase-review/actions'

export function ShowcaseReviewTabsContainer({
  generations,
  queueCount,
  hasActiveWork = false,
  childrenQueue,
}: {
  generations: StaffCompletedGeneration[]
  queueCount: number
  hasActiveWork?: boolean
  childrenQueue: React.ReactNode
}) {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<'send-to-review' | 'review-queue'>(
    queueCount > 0 ? 'review-queue' : 'send-to-review'
  )

  useEffect(() => {
    if (!hasActiveWork) return

    const interval = setInterval(async () => {
      try {
        const res = await tickShowcaseQueueAction()
        if (res.active) {
          router.refresh()
        }
      } catch (err) {
        console.error('[showcase-review] poller error:', err)
      }
    }, 4000)

    return () => clearInterval(interval)
  }, [hasActiveWork, router])

  return (
    <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as any)} className="w-full">
      <TabsList className="grid h-11 w-full max-w-md grid-cols-2">
        <TabsTrigger value="send-to-review" className="text-sm font-medium">
          Send to Review
        </TabsTrigger>
        <TabsTrigger value="review-queue" className="flex items-center justify-center gap-2 text-sm font-medium">
          <span>Review Queue</span>
          {hasActiveWork ? (
            <span className="relative flex h-2 w-2" title="1080p generation in progress">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-foreground opacity-30" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-foreground" />
            </span>
          ) : null}
          {queueCount > 0 ? (
            <Badge variant="secondary" className="px-1.5 py-0 text-xs font-semibold">
              {queueCount}
            </Badge>
          ) : null}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="send-to-review" className="mt-6">
        <ShowcaseStaffPromoteSection
          generations={generations}
          onQueued={() => setActiveTab('review-queue')}
        />
      </TabsContent>

      <TabsContent value="review-queue" className="mt-6">
        {childrenQueue}
      </TabsContent>
    </Tabs>
  )
}
