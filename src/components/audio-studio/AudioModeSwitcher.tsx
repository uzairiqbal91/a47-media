'use client'

import { AudioLines, ChevronDown, Mic, Music2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { AudioStudioMode } from '@/lib/ai/audio-scene-model'

interface AudioModeSwitcherProps {
  mode: AudioStudioMode
  onChange(mode: AudioStudioMode): void
  availableModes?: readonly AudioStudioMode[]
}

const modes = [
  { value: 'sound-scene', label: 'Sound Scene', icon: AudioLines },
  { value: 'voiceover', label: 'Voiceover', icon: Mic },
  { value: 'music', label: 'Music', icon: Music2 },
] as const

export function AudioModeSwitcher({ mode, onChange, availableModes = ['sound-scene', 'voiceover'] }: AudioModeSwitcherProps) {
  const selected = modes.find(item => item.value === mode)!
  const Icon = selected.icon
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={`Audio mode: ${selected.label}`}
          className="h-12 w-full justify-start gap-3 rounded-xl border-border bg-white px-4 text-base font-semibold text-foreground hover:bg-muted">
          <Icon className="h-5 w-5" aria-hidden="true" />
          {selected.label}
          <ChevronDown className="ml-auto h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="theme-creator w-[var(--radix-dropdown-menu-trigger-width)] rounded-lg border-border bg-white p-1 text-foreground">
        <DropdownMenuRadioGroup value={mode} onValueChange={value => {
          if (availableModes.includes(value as AudioStudioMode)) onChange(value as AudioStudioMode)
        }}>
          {modes.filter(item => availableModes.includes(item.value)).map(({ value, label, icon: ItemIcon }) => (
            <DropdownMenuRadioItem key={value} value={value} className="min-h-11 gap-3 rounded-lg">
              <ItemIcon className="h-4 w-4" aria-hidden="true" />{label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
