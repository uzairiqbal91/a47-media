import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { ReviewTabs } from '@/components/mission-control/ads/ReviewTabs'
import { UniversalLessonCard, type UniversalLessonView } from '@/components/mission-control/ads/UniversalLessonCard'
import { parseLessonBans } from '@/lib/learning/lessons'
import { canApproveUniversalLessons, listUniversalLessons, type UniversalLessonRow } from '@/lib/learning/universal-ad-lessons'
import { requireStaff } from '../../require-staff'
import { approveUniversalLessonAction, closeUniversalLessonAction } from './actions'

/**
 * `/mission-control/ads/review/universal` — ENG-2100, staff only: universal ad lessons, proposed from
 * Ad review ("This applies to every brand" on a Fix or Drop). Andre approves, edits or undoes them;
 * any staff member can undo or dismiss. Opening the page makes no paid call.
 */
export const dynamic = 'force-dynamic'

async function sourceVideos(service: Awaited<ReturnType<typeof createServiceClient>>, rows: UniversalLessonRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((row) => row.source_review_id).filter((id): id is string => Boolean(id)))]
  if (ids.length === 0) return new Map()
  const { data } = await service.from('ad_reviews').select('id, ad_test_video_id').in('id', ids)
  return new Map(((data ?? []) as Array<{ id: string; ad_test_video_id: string }>).map((row) => [row.id, row.ad_test_video_id]))
}

function view(row: UniversalLessonRow, videos: Map<string, string>): UniversalLessonView {
  return {
    id: row.id,
    text: row.rule_text,
    targets: Array.isArray(row.targets) ? row.targets : [],
    bans: (parseLessonBans(row.check_spec) ?? []).map((ban) => ban.pattern.replace('_', ' ')),
    status: row.status,
    proposedAt: row.created_at,
    updatedAt: row.updated_at,
    sourceVideoId: row.source_review_id ? (videos.get(row.source_review_id) ?? null) : null,
  }
}

export default async function MissionControlUniversalLessonsPage() {
  const staff = await requireStaff('mission-control/ads/review/universal')
  const canApprove = canApproveUniversalLessons({ email: staff.email, email_confirmed_at: staff.emailConfirmedAt })
  const service = await createServiceClient()
  const listed = await listUniversalLessons(service)
  const rows = listed.ok ? listed.rows : []
  const videos = await sourceVideos(service, rows)

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="space-y-3">
          <Link href="/mission-control/ads" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="h-4 w-4" />
            Ad library
          </Link>
          <div>
            <h1 className="type-heading-sm lg:type-heading-md text-foreground">Ad review</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Lessons for every brand’s video ads, proposed from a Fix or Drop with “This applies to every brand” ticked. They are rewritten without brand or product names. Only Andre approves or edits one; any staff member can undo it. Approved lessons come before each brand’s own lessons, and a brand’s own lesson wins when they disagree. A ban (emoji, hashtags, exclamation marks) also applies to customers’ own video ads; other lessons only to brand workspaces. Staff only.
            </p>
          </div>
          <ReviewTabs current="universal" />
        </div>
        {!listed.ok ? (
          <p className="text-sm text-muted-foreground" data-testid="universal-state">
            {listed.missing ? 'Universal lessons aren’t set up here yet.' : 'The universal lessons couldn’t be read. Try again in a minute.'}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="universal-state">No universal lessons yet.</p>
        ) : (
          <ul role="list" aria-label="Universal lessons" className="space-y-3">
            {rows.map((row) => (
              <UniversalLessonCard
                key={row.id}
                lesson={view(row, videos)}
                canApprove={canApprove}
                approve={approveUniversalLessonAction}
                close={closeUniversalLessonAction}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
