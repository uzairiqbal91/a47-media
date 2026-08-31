'use client'

import { SettingsForm } from './SettingsForm'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import { useRouter } from 'next/navigation'

interface SettingsDialogProps {
  user: User
  publisher: Publisher | null
  closeMode: 'back' | 'dashboard'
}

export function SettingsDialog({ user, publisher, closeMode }: SettingsDialogProps) {
  const router = useRouter()

  function restoreSettingsTriggerFocus() {
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(
        '[data-settings-return-focus], button[aria-label^="Open account menu"], nav[aria-label="Primary"] button[aria-haspopup="dialog"]'
      )?.focus()
    })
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
      <DialogContent className="theme-creator inset-0 flex min-h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 border-0 p-0 pt-[var(--safe-top)] pb-[var(--safe-bottom)] sm:rounded-none lg:inset-auto lg:left-1/2 lg:top-1/2 lg:h-[min(48rem,calc(100dvh-4rem))] lg:min-h-0 lg:w-[min(72rem,calc(100vw-4rem))] lg:max-w-none lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-lg lg:border">
        <header className="flex shrink-0 border-b border-border px-4 py-4 pr-14 lg:px-8 lg:py-5">
          <div>
            <DialogTitle className="font-display text-2xl font-medium text-foreground">Settings</DialogTitle>
            <DialogDescription className="mt-1">Manage your account settings and billing.</DialogDescription>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 lg:px-8 lg:py-6">
          <SettingsForm user={user} publisher={publisher} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
