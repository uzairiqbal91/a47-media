'use client'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { PreviewClientSlug, PreviewConnectorPlatform } from '@/lib/mission-control/preview/types'
import { usePreviewSession } from './PreviewSessionProvider'
import { usePreviewDialogFocus } from './usePreviewDialogFocus'

export function PreviewConnectorDialog({ clientSlug, platform, onClose }: { clientSlug: PreviewClientSlug; platform: PreviewConnectorPlatform; onClose: () => void }) {
  const dialogFocus = usePreviewDialogFocus()
  const { state, commitPatch } = usePreviewSession()
  const connector = state.clients[clientSlug].connectors[platform]

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent {...dialogFocus} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Connect {platform === 'linkedin' ? 'LinkedIn' : 'Instagram'}</DialogTitle>
          <DialogDescription>Choose a fictional account. This connection is simulated and stays in your preview session.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-3">
          {connector.accountChoices.map((accountName) => (
            <li key={accountName}>
              <Button variant="outline" className="min-h-11 w-full" onClick={async () => {
                await commitPatch({ type: 'connector.connection.set', clientSlug, platform, connected: true, accountName })
                onClose()
              }}>Use {accountName}</Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
