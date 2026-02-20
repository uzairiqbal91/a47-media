'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/LegacyButton'

interface DeleteLensButtonProps {
  lensId: string
  lensName: string
}

export function DeleteLensButton({ lensId, lensName }: DeleteLensButtonProps) {
  const router = useRouter()
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [confirmText, setConfirmText] = useState('')

  const handleDelete = async () => {
    if (confirmText !== lensName) {
      return
    }

    setIsDeleting(true)

    try {
      const supabase = createClient()

      // Delete the lens (cascade will handle versions)
      const { error } = await supabase
        .from('lenses')
        .delete()
        .eq('id', lensId)

      if (error) throw error

      // Redirect to lens list
      router.push('/dashboard/lens')
      router.refresh()
    } catch (error) {
      console.error('Error deleting lens:', error)
      alert('Failed to delete lens. Please try again.')
      setIsDeleting(false)
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="lg"
        onClick={() => setIsConfirmOpen(true)}
        className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
        </svg>
        Delete
      </Button>

      {/* Confirmation Modal */}
      {isConfirmOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/50 z-50"
            onClick={() => !isDeleting && setIsConfirmOpen(false)}
          />

          {/* Modal */}
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-8">
              {/* Icon */}
              <div className="w-16 h-16 bg-rose-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <svg className="w-8 h-8 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>

              {/* Content */}
              <h3 className="text-2xl font-bold text-neutral-900 text-center mb-3">
                Delete House Lens?
              </h3>
              <p className="text-neutral-600 text-center mb-6">
                This action cannot be undone. This will permanently delete the lens
                <span className="font-semibold"> "{lensName}"</span> and all its version history.
              </p>

              {/* Confirmation Input */}
              <div className="mb-6">
                <label className="block text-sm font-semibold text-neutral-700 mb-2">
                  Type <span className="text-rose-600">{lensName}</span> to confirm:
                </label>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border-2 border-neutral-200 focus:border-brand focus:outline-none transition-colors"
                  placeholder={lensName}
                  disabled={isDeleting}
                />
              </div>

              {/* Actions */}
              <div className="flex gap-3">
                <button
                  onClick={() => setIsConfirmOpen(false)}
                  disabled={isDeleting}
                  className="flex-1 px-6 py-3 rounded-xl font-semibold text-neutral-700 bg-neutral-100 hover:bg-neutral-200 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDelete}
                  disabled={confirmText !== lensName || isDeleting}
                  className="flex-1 px-6 py-3 rounded-xl font-semibold text-white bg-rose-600 hover:bg-rose-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {isDeleting ? (
                    <>
                      <svg className="animate-spin h-5 w-5" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Deleting...
                    </>
                  ) : (
                    'Delete Lens'
                  )}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  )
}
