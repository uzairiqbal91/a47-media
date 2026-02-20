'use client'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

interface SocialConnectModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  platform: string
  icon: React.ReactNode
}

export function SocialConnectModal({ open, onOpenChange, platform, icon }: SocialConnectModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-3">
            {icon}
            Connect {platform}
          </DialogTitle>
        </DialogHeader>

        <div className="py-4 space-y-4">
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] leading-relaxed">
            Connect your <strong>{platform}</strong> account to publish content directly from Media Workbench.
            This integration is coming soon — we&apos;ll notify you when it&apos;s available.
          </p>

          <div className="bg-muted/50 rounded-lg p-4">
            <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
              When connected, you&apos;ll be able to:
            </p>
            <ul className="mt-2 space-y-1 text-xs text-foreground font-['Montserrat',sans-serif]">
              <li>• Publish content directly to {platform}</li>
              <li>• Schedule posts for optimal timing</li>
              <li>• Track engagement metrics</li>
            </ul>
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="font-['Montserrat',sans-serif] font-semibold"
          >
            Got it
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
