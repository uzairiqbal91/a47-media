'use client'

import { useRef, type MouseEvent } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { HowItWorksGuide } from '@/components/help/HowItWorksGuide'

export function HowItWorksDialog() {
  const saving = useRef(false)
  const navigating = useRef(false)
  const router = useRouter()

  async function saveDismissal() {
    if (saving.current) return
    saving.current = true
    try {
      const response = await fetch('/api/dashboard/how-it-works/dismiss', {
        method: 'POST',
        keepalive: true,
      })
      if (!response.ok) throw new Error('Dismissal was not saved')
      router.refresh()
    } catch {
      toast.error(
        "We couldn't save your choice. This guide may appear again.",
        {
          action: { label: 'Retry', onClick: () => void saveDismissal() },
        },
      )
    } finally {
      saving.current = false
    }
  }

  function dismiss() {
    void saveDismissal()
  }

  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    navigating.current =
      !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
  }

  return (
    <HowItWorksGuide
      onDismiss={dismiss}
      onNavigate={navigate}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (!navigating.current)
          document.getElementById('dashboard-home')?.focus()
      }}
    />
  )
}
