import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MusicStarterCard, VOICE_PORTRAITS, VoiceCard } from './audio-cards'
import { MUSIC_STARTERS } from '@/lib/dashboard/music-starters'

describe('VoiceCard', () => {
  it('shows the landing portrait for a starter voice', () => {
    const { container } = render(<VoiceCard name="Maia" descriptor="Intellect and gentleness." picked={false} onPick={() => {}} />)
    expect(container.querySelector('img')).toHaveAttribute('src', VOICE_PORTRAITS.Maia)
    expect(screen.getByRole('button', { name: 'Select Maia' })).toBeInTheDocument()
  })

  it('keeps the person icon for a voice without a portrait', () => {
    const { container } = render(<VoiceCard name="Cherry" descriptor="Sunny." picked={false} onPick={() => {}} />)
    expect(container.querySelector('img')).toBeNull()
  })

  it('ships every portrait', () => {
    for (const src of Object.values(VOICE_PORTRAITS)) expect(existsSync(join(process.cwd(), 'public', src)), src).toBe(true)
  })
})

describe('MusicStarterCard', () => {
  it('names the brief and what it sets', () => {
    render(<MusicStarterCard title="Café morning" coverSrc="/studio/music/cafe-morning.jpg" tags={['Background', '30 s']} onUse={() => {}} />)
    expect(screen.getByRole('button', { name: 'Use the Café morning brief, Background, 30 s' })).toBeInTheDocument()
  })

  it('ships every starter cover', () => {
    for (const { coverSrc } of MUSIC_STARTERS) expect(existsSync(join(process.cwd(), 'public', coverSrc)), coverSrc).toBe(true)
  })
})
