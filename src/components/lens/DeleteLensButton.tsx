'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

interface ArchiveLensButtonProps {
  lensId: string
  lensName: string
}

interface ArchiveDependency {
  type: string
  id?: string
  name?: string
  link: string
}

export function ArchiveLensButton({ lensId, lensName }: ArchiveLensButtonProps) {
  const router = useRouter()
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const [isArchiving, setIsArchiving] = useState(false)
  const [blockedDependencies, setBlockedDependencies] = useState<ArchiveDependency[] | null>(null)

  const handleArchive = async () => {
    setIsArchiving(true)

    try {
      const res = await fetch(`/api/lens/${lensId}/archive`, { method: 'POST' })
      const data = await res.json()

      if (data.blocked) {
        setBlockedDependencies(data.dependencies)
        setIsArchiving(false)
        return
      }

      if (data.archived) {
        router.push('/dashboard/lens')
        router.refresh()
      } else {
        throw new Error(data.error || 'Failed to archive lens')
      }
    } catch (error) {
      console.error('Error archiving lens:', error)
      alert('Failed to archive lens. Please try again.')
      setIsArchiving(false)
    }
  }

  const closeModal = () => {
    if (!isArchiving) {
      setIsConfirmOpen(false)
      setBlockedDependencies(null)
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="lg"
        onClick={() => setIsConfirmOpen(true)}
        className="text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
        </svg>
        Archive
      </Button>

      {/* Confirmation Modal */}
      {isConfirmOpen && (
        <>
          <div
            className="fixed inset-0 bg-black/50 z-50"
            onClick={closeModal}
          />

          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-card rounded-2xl shadow-2xl max-w-md w-full p-8">
              {blockedDependencies ? (
                <>
                  <div className="w-16 h-16 bg-amber-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                    <svg className="w-8 h-8 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                  </div>
                  <h3 className="text-2xl font-bold text-foreground text-center mb-3">
                    Cannot archive this lens
                  </h3>
                  <p className="text-muted-foreground text-center mb-4">
                    Resolve these dependencies first:
                  </p>
                  <ul className="space-y-2 mb-6">
                    {blockedDependencies.map((dep, i) => (
                      <li key={i} className="flex items-center gap-2 text-sm">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0" />
                        {dep.type === 'automation' ? (
                          <span>
                            Active automation{' '}
                            <a href={dep.link} className="text-primary underline font-medium">
                              {dep.name || 'Unnamed'}
                            </a>
                          </span>
                        ) : dep.type === 'default_lens' ? (
                          <span>
                            Set as{' '}
                            <a href={dep.link} className="text-primary underline font-medium">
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
                  <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-6">
                    <svg className="w-8 h-8 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                    </svg>
                  </div>
                  <h3 className="text-2xl font-bold text-foreground text-center mb-3">
                    Archive House Lens?
                  </h3>
                  <p className="text-muted-foreground text-center mb-6">
                    <span className="font-semibold">"{lensName}"</span> will be hidden from selection. Your runs and generated content will remain in your library.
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
                      onClick={handleArchive}
                      disabled={isArchiving}
                    >
                      {isArchiving ? (
                        <>
                          <svg className="animate-spin h-5 w-5" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                          </svg>
                          Archiving...
                        </>
                      ) : (
                        'Archive Lens'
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

/** @deprecated Use ArchiveLensButton instead */
export const DeleteLensButton = ArchiveLensButton
