'use client'

import Image from 'next/image'
import { Loader2, Check, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { VideoWizardData, HeyGenAvatar } from '@/types/video'

interface AvatarStepProps {
  wizardData: VideoWizardData
  updateWizardData: (updates: Partial<VideoWizardData>) => void
  avatars: HeyGenAvatar[]
  loading: boolean
  error: string | null
}

export function AvatarStep({
  wizardData,
  updateWizardData,
  avatars,
  loading,
  error,
}: AvatarStepProps) {
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Loading avatars...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
        <AlertCircle className="w-8 h-8 text-destructive" />
        <p className="text-sm text-destructive">{error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground mb-1">
          Choose Avatar
        </h3>
        <p className="text-sm text-muted-foreground">
          Select an AI avatar to present your video
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 max-h-[450px] overflow-y-auto">
        {avatars.map((avatar) => {
          const selected = wizardData.avatarId === avatar.avatar_id
          return (
            <button
              key={avatar.avatar_id}
              onClick={() => updateWizardData({ avatarId: avatar.avatar_id })}
              className={cn(
                'relative rounded-lg overflow-hidden border-2 transition-all hover:shadow-lg',
                selected
                  ? 'border-primary shadow-lg ring-1 ring-primary/20'
                  : 'border-border hover:border-primary/50'
              )}
            >
              <div className="aspect-square bg-muted relative">
                {avatar.preview_image_url ? (
                  <Image
                    src={avatar.preview_image_url}
                    alt={avatar.avatar_name}
                    fill
                    className="object-cover"
                    sizes="(max-width: 768px) 50vw, 25vw"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs">
                    No preview
                  </div>
                )}
                {selected && (
                  <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-primary flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 text-white" />
                  </div>
                )}
              </div>
              <div className="p-2 bg-card">
                <p className="text-xs font-medium text-foreground truncate">
                  {avatar.avatar_name}
                </p>
              </div>
            </button>
          )
        })}
      </div>

      {avatars.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-8">
          No avatars available
        </p>
      )}
    </div>
  )
}
