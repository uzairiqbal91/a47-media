'use client'

import { useState, useEffect } from 'react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Sparkles, Video, Users, GraduationCap } from 'lucide-react'

const STORAGE_KEY = 'hackathon_welcome_dismissed_v1'

const THEMES = [
  {
    icon: Video,
    name: 'AI News Anchor',
    description: 'Create realistic AI-generated news anchors delivering headlines.',
    prize: 'RM 2,000',
  },
  {
    icon: Users,
    name: 'Social Media Brand Avatar',
    description: 'Design AI avatars for TikTok or Instagram Reels.',
    prize: 'RM 2,000',
  },
  {
    icon: GraduationCap,
    name: 'AI Explainer',
    description: 'Produce educational explainer videos using AI.',
    prize: 'RM 2,000',
  },
]

export function HackathonWelcomeOverlay() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!localStorage.getItem(STORAGE_KEY)) {
      setOpen(true)
    }
  }, [])

  const handleDismiss = () => {
    localStorage.setItem(STORAGE_KEY, 'true')
    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => {
      if (!isOpen) handleDismiss()
    }}>
      <DialogContent className="sm:max-w-[520px] bg-secondary border-sidebar-border text-sidebar-foreground p-0 gap-0">
        {/* Header */}
        <div className="px-8 pt-8 pb-4 text-center">
          <div className="inline-flex items-center gap-2 bg-primary/15 text-primary px-4 py-1.5 rounded-full text-sm font-semibold mb-4">
            <Sparkles className="h-4 w-4" />
            SEEDANCE
          </div>
          <h2 className="text-2xl font-display font-bold text-sidebar-foreground mb-2">
            Welcome to the Hackathon
          </h2>
          <p className="text-sidebar-muted-foreground text-sm font-sans">
            Your mission: Create a short AI video in one of three categories.
          </p>
        </div>

        {/* Themes */}
        <div className="px-8 py-4 space-y-3">
          {THEMES.map((theme) => {
            const Icon = theme.icon
            return (
              <div
                key={theme.name}
                className="flex items-start gap-4 bg-white/5 rounded-lg p-4 border border-white/10"
              >
                <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-primary/15 flex items-center justify-center">
                  <Icon className="h-5 w-5 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-sidebar-foreground">{theme.name}</h3>
                    <span className="text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full whitespace-nowrap">
                      {theme.prize}
                    </span>
                  </div>
                  <p className="text-xs text-sidebar-muted-foreground mt-1">{theme.description}</p>
                </div>
              </div>
            )
          })}
        </div>

        {/* Footer */}
        <div className="px-8 pb-8 pt-4 text-center">
          <p className="text-sm text-sidebar-muted-foreground mb-4">
            You have <span className="font-bold text-sidebar-foreground">240 credits</span> to play with. Let&apos;s go!
          </p>
          <Button
            onClick={handleDismiss}
            className="w-full bg-primary hover:bg-primary/85 text-white font-semibold h-11 shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)] hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)] transition-all duration-300"
          >
            Start Creating
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
