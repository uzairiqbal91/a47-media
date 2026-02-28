'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { LensSummaryCard } from './LensSummaryCard'
import type { CardSummary } from '@/lib/lens/types'
import type { ArchiveDependency, ArchiveResponse } from '@/types/lens'

interface LensItem {
  id: string
  name: string
  isDefinitive: boolean
  cardSummary: CardSummary | null
}

interface LensCardGridProps {
  lenses: LensItem[]
  iconColors: string[]
}

export function LensCardGrid({ lenses, iconColors }: LensCardGridProps) {
  const router = useRouter()
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const [isArchiving, setIsArchiving] = useState(false)
  const [blockedDependencies, setBlockedDependencies] = useState<ArchiveDependency[] | null>(null)

  const getIconColor = (index: number) => iconColors[index % iconColors.length]

  const handleArchiveConfirm = async () => {
    if (!archivingId) return

    setIsArchiving(true)
    try {
      const res = await fetch(`/api/lens/${archivingId}/archive`, { method: 'POST' })
      const data: ArchiveResponse = await res.json()

      if (res.status === 409 && data.blocked) {
        setBlockedDependencies(data.dependencies || [])
        setIsArchiving(false)
        return
      }

      if (data.archived) {
        setArchivingId(null)
        setBlockedDependencies(null)
        router.refresh()
      } else {
        throw new Error(data.error || 'Failed to archive lens')
      }
    } catch (err) {
      console.error('Error archiving lens:', err)
      alert('Failed to archive lens. Please try again.')
    } finally {
      setIsArchiving(false)
    }
  }

  const closeModal = () => {
    if (!isArchiving) {
      setArchivingId(null)
      setBlockedDependencies(null)
    }
  }

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {lenses.map((lens, index) => (
          <Link key={lens.id} href={`/dashboard/lens/${lens.id}`} className="block">
            <LensSummaryCard
              lensName={lens.name}
              cardSummary={lens.cardSummary}
              variant="listing"
              iconColor={getIconColor(index)}
              isActive={lens.isDefinitive}
              onDelete={() => setArchivingId(lens.id)}
            />
          </Link>
        ))}
      </div>

      {/* Archive Confirmation Dialog */}
      {archivingId && (
        <>
          <div
            className="fixed inset-0 bg-black/50 z-50"
            onClick={closeModal}
          />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-card rounded-2xl shadow-2xl max-w-sm w-full p-8">
              {blockedDependencies ? (
                <>
                  <div className="w-14 h-14 bg-amber-500/10 rounded-full flex items-center justify-center mx-auto mb-5">
                    <svg className="w-7 h-7 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                  </div>
                  <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-center mb-2">
                    Cannot archive this lens
                  </h3>
                  <p className="text-sm text-muted-foreground text-center mb-4">
                    Resolve these dependencies first:
                  </p>
                  <ul className="space-y-2 mb-6">
                    {blockedDependencies.map((dep, i) => (
                      <li key={i} className="flex items-center gap-2 text-sm">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0" />
                        {dep.type === 'automation' ? (
                          <span>
                            Active automation{' '}
                            <a href={dep.link} className="text-primary underline font-medium" onClick={(e) => e.stopPropagation()}>
                              {dep.name || 'Unnamed'}
                            </a>
                          </span>
                        ) : dep.type === 'default_lens' ? (
                          <span>
                            Set as{' '}
                            <a href={dep.link} className="text-primary underline font-medium" onClick={(e) => e.stopPropagation()}>
                              default lens in Settings
                            </a>
                          </span>
                        ) : (
                          <span>{dep.type}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <Button variant="outline" className="w-full" onClick={closeModal}>
                    Got it
                  </Button>
                </>
              ) : (
                <>
                  <div className="w-14 h-14 bg-muted rounded-full flex items-center justify-center mx-auto mb-5">
                    <svg className="w-7 h-7 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                    </svg>
                  </div>
                  <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-center mb-2">
                    Archive this house lens?
                  </h3>
                  <p className="text-sm text-muted-foreground text-center mb-6">
                    This lens will be hidden from selection. Your runs and generated content will remain in your library.
                  </p>
                  <div className="flex gap-3">
                    <Button
                      variant="outline"
                      className="flex-1"
                      onClick={closeModal}
                      disabled={isArchiving}
                    >
                      Cancel
                    </Button>
                    <Button
                      className="flex-1"
                      onClick={handleArchiveConfirm}
                      disabled={isArchiving}
                    >
                      {isArchiving ? (
                        <>
                          <svg className="animate-spin h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                          </svg>
                          Archiving...
                        </>
                      ) : (
                        'Archive'
                      )}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}
