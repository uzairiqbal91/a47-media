'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { LensSummaryCard } from './LensSummaryCard'
import type { CardSummary } from '@/lib/lens/types'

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
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const getIconColor = (index: number) => iconColors[index % iconColors.length]

  const handleDeleteConfirm = async () => {
    if (!deletingId) return

    setIsDeleting(true)
    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('lenses')
        .delete()
        .eq('id', deletingId)

      if (error) throw error

      setDeletingId(null)
      router.refresh()
    } catch (err) {
      console.error('Error deleting lens:', err)
      alert('Failed to delete lens. Please try again.')
    } finally {
      setIsDeleting(false)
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
              onDelete={() => setDeletingId(lens.id)}
            />
          </Link>
        ))}
      </div>

      {/* Delete Confirmation Dialog */}
      {deletingId && (
        <>
          <div
            className="fixed inset-0 bg-black/50 z-50"
            onClick={() => !isDeleting && setDeletingId(null)}
          />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-card rounded-2xl shadow-2xl max-w-sm w-full p-8">
              <div className="w-14 h-14 bg-destructive/10 rounded-full flex items-center justify-center mx-auto mb-5">
                <svg className="w-7 h-7 text-destructive" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </div>
              <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-center mb-2">
                Delete this house lens?
              </h3>
              <p className="text-sm text-muted-foreground text-center mb-6">
                This will permanently delete this lens and all its version history. This action cannot be undone.
              </p>
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => setDeletingId(null)}
                  disabled={isDeleting}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  className="flex-1"
                  onClick={handleDeleteConfirm}
                  disabled={isDeleting}
                >
                  {isDeleting ? (
                    <>
                      <svg className="animate-spin h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Deleting...
                    </>
                  ) : (
                    'Delete'
                  )}
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  )
}
