import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { STUDIO_ILLUSTRATION, StarterRow, StudioEmptyState } from './studio-empty-state'

describe('StudioEmptyState', () => {
  it('shows the studio illustration, title, subtitle, starters and action in that order', () => {
    render(
      <StudioEmptyState studio="audio" title="Audio Studio" subtitle="Start with a sound." action={<button type="button">Browse all sounds</button>}>
        <StarterRow label="Starter sounds">
          <span key="a">One</span>
          <span key="b">Two</span>
          <span key="c">Three</span>
        </StarterRow>
      </StudioEmptyState>,
    )
    const state = screen.getByTestId('studio-empty-state')
    expect(state.querySelector('img')).toHaveAttribute('src', STUDIO_ILLUSTRATION.audio)
    expect(screen.getByRole('heading', { level: 1, name: 'Audio Studio' })).toBeInTheDocument()
    const row = screen.getByRole('list', { name: 'Starter sounds' })
    expect(within(row).getAllByRole('listitem')).toHaveLength(3)
    // Full width, three columns on desktop: never an auto-fill grid that shrinks to its content.
    expect(row).toHaveClass('w-full', 'lg:grid-cols-3')
    expect(row.compareDocumentPosition(screen.getByRole('button', { name: 'Browse all sounds' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('ships a transparent illustration for every studio', () => {
    for (const src of Object.values(STUDIO_ILLUSTRATION)) {
      const png = readFileSync(join(process.cwd(), 'public', src))
      // PNG IHDR colour type 6 = RGBA (the old Image crop was type 2, RGB, with a black box baked in).
      expect(png.readUInt8(25), src).toBe(6)
    }
  })

  it('is the only empty state the studios use', () => {
    const studios = [
      'src/components/ai-images/NewDirectionImageStage.tsx',
      'src/components/ai-videos/NewDirectionVideoStage.tsx',
      'src/components/audio-studio/SoundSceneStudio.tsx',
      'src/components/ai-voice/VoiceStudio.tsx',
      'src/components/audio-studio/MusicStudio.tsx',
    ]
    for (const file of studios) {
      const source = readFileSync(join(process.cwd(), file), 'utf8')
      expect(source, file).toContain('<StudioEmptyState')
      expect(source, file).not.toContain('<StudioIntro')
    }
  })

  it('lays out Image and Video starters like Audio: a StarterRow at one cover ratio, never a masonry', () => {
    for (const file of ['src/components/ai-images/NewDirectionImageStage.tsx', 'src/components/ai-videos/NewDirectionVideoStage.tsx']) {
      const source = readFileSync(join(process.cwd(), file), 'utf8')
      expect(source, file).toContain('<StarterRow label="Starter templates">')
      expect(source, file).toContain('aspectRatio={STARTER_COVER_RATIO}')
      expect(source, file).not.toContain('<TemplateMasonry label="Starter templates"')
    }
  })
})
