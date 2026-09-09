'use client'

import { SettingsForm } from './SettingsForm'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import { useRouter } from 'next/navigation'
import { useRef } from 'react'

interface SettingsDialogProps {
  user: User
  publisher: Publisher | null
  hasPassword: boolean | null
  closeMode: 'back' | 'dashboard'
}

export function SettingsDialog({ user, publisher, hasPassword, closeMode }: SettingsDialogProps) {
  const router = useRouter()
  const openerRef = useRef<HTMLElement | null>(null)

  if (
    openerRef.current === null
    && typeof document !== 'undefined'
    && document.activeElement instanceof HTMLElement
    && document.activeElement !== document.body
  ) {
    openerRef.current = document.activeElement
  }

  function restoreSettingsTriggerFocus() {
    const focusTrigger = () => {
      const explicit = document.querySelector<HTMLElement>('[data-settings-return-focus]')
      if (explicit?.isConnected) {
        explicit.focus()
        explicit.removeAttribute('data-settings-return-focus')
        return
      }

      const remembered = openerRef.current
      if (remembered?.isConnected) {
        remembered.focus()
        return
      }

      const candidates = Array.from(document.querySelectorAll<HTMLElement>(
        'nav[aria-label="Primary"] button[aria-haspopup="dialog"], button[aria-label^="Open account menu"]'
      ))
      const trigger = candidates.find((candidate) => (
        candidate.getClientRects().length > 0 && !candidate.closest('[aria-hidden="true"]')
      ))
      trigger?.focus()
    }

    const observer = new MutationObserver(() => {
      if (document.querySelector('[role="dialog"]')) return
      observer.disconnect()
      focusTrigger()
    })

    observer.observe(document.body, { childList: true, subtree: true })
    window.setTimeout(() => observer.disconnect(), 5_000)
  }

  function closeSettings() {
    if (closeMode === 'back') {
      router.back()
      restoreSettingsTriggerFocus()
      return
    }

    router.replace('/dashboard')
    restoreSettingsTriggerFocus()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && closeSettings()}>
      <DialogContent className="theme-creator left-1/2 top-1/2 flex h-[min(44rem,calc(100dvh-2rem))] w-[calc(100%-1.5rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-0 overflow-hidden rounded-2xl border p-0 shadow-2xl lg:h-[min(48rem,calc(100dvh-4rem))] lg:w-[min(72rem,calc(100vw-4rem))] lg:max-w-none lg:rounded-lg">
        <header className="flex shrink-0 border-b border-border px-4 py-4 pr-14 lg:px-8 lg:py-5">
          <div>
            <DialogTitle className="font-display text-2xl font-medium text-foreground">Settings</DialogTitle>
            <DialogDescription className="mt-1">Manage your account settings and billing.</DialogDescription>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 lg:px-8 lg:py-6">
          <SettingsForm user={user} publisher={publisher} hasPassword={hasPassword} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
