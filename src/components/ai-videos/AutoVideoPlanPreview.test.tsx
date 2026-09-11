import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AutoVideoPlan } from '@/lib/ai/ai-video-auto-contracts'
import { AutoVideoPlanPreview } from './AutoVideoPlanPreview'

const plan: AutoVideoPlan = {
  version: 1, policyVersion: 1, inputFingerprint: 'a'.repeat(64),
  model: 'wan2.7-t2v', operation: 'attach_audio',
  referenceUses: [{ referenceIndex: 0, use: 'audio_track' }],
  settings: { duration: 5, ratio: '16:9', resolution: '720P', audio: 'track' },
  quantity: 1, estimatedCredits: 40, estimateKind: 'exact',
  reasonCode: 'audio_attachment', reason: 'Create visuals with the supplied audio track.',
  warnings: ['The audio may be trimmed.'], source: 'ai',
}

describe('AutoVideoPlanPreview', () => {
  it('presents accessible public settings, reference mapping, reason, and warnings', () => {
    render(<AutoVideoPlanPreview plan={plan} />)
    const preview = screen.getByRole('region', { name: 'Automatic video configuration' })
    expect(preview).toHaveAttribute('aria-live', 'polite')
    const labels = {
      Model: 'Wan 2.7', Operation: 'Attach audio', Duration: '5 seconds',
      'Aspect ratio': '16:9', Resolution: '720p', Audio: 'Supplied audio track',
      Quantity: '1 video', 'Credit commitment': '40 credits', Reason: plan.reason,
      Warnings: plan.warnings[0], 'Reference uses': 'Reference 1: Audio track',
    }
    for (const [label, value] of Object.entries(labels)) {
      expect(within(preview).getByLabelText(label)).toHaveTextContent(value)
    }
    expect(within(preview).queryByRole('combobox')).not.toBeInTheDocument()
  })

  it.each([
    ['exact', '40 credits'],
    ['maximum_hold', 'Up to 40 credits held upfront'],
    ['provider_reconciled', '40 credits held upfront'],
  ] as const)('explains the %s credit commitment', (estimateKind, copy) => {
    render(<AutoVideoPlanPreview plan={{ ...plan, estimateKind }} />)
    expect(screen.getByLabelText('Credit commitment')).toHaveTextContent(copy)
    if (estimateKind !== 'exact') expect(screen.getByLabelText('Credit commitment')).toHaveTextContent(/final (usage|credits).*reconciled/i)
  })

  it('labels provider-dependent settings and deterministic fallback without invented values', () => {
    render(<AutoVideoPlanPreview plan={{
      ...plan, source: 'deterministic', referenceUses: [], warnings: [], estimatedCredits: 1,
      settings: { duration: 'provider_determined', ratio: 'source_derived', resolution: 'provider_determined', audio: 'native' },
    }} />)
    expect(screen.getByLabelText('Selection')).toHaveTextContent('Conservative automatic fallback')
    expect(screen.getByLabelText('Duration')).toHaveTextContent('Provider determined')
    expect(screen.getByLabelText('Aspect ratio')).toHaveTextContent('From source')
    expect(screen.getByLabelText('Resolution')).toHaveTextContent('Provider determined')
    expect(screen.getByLabelText('Audio')).toHaveTextContent('Model default')
    expect(screen.getByLabelText('Credit commitment')).toHaveTextContent(/^Credit commitment1 credit$/)
    expect(screen.queryByLabelText('Warnings')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Reference uses')).toHaveTextContent('No references')
  })

  it('names every supported reference use in input order', () => {
    render(<AutoVideoPlanPreview plan={{ ...plan, referenceUses: [
      { referenceIndex: 0, use: 'source_image' }, { referenceIndex: 1, use: 'visual_reference' },
      { referenceIndex: 2, use: 'character_reference' }, { referenceIndex: 3, use: 'reference_video' },
      { referenceIndex: 4, use: 'audio_reference' }, { referenceIndex: 5, use: 'edit_video' },
      { referenceIndex: 6, use: 'appearance_image' }, { referenceIndex: 7, use: 'motion_video' },
    ] }} />)
    expect(within(screen.getByLabelText('Reference uses')).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Reference 1: Source image', 'Reference 2: Visual reference', 'Reference 3: Character reference',
      'Reference 4: Video reference', 'Reference 5: Audio reference', 'Reference 6: Video to edit',
      'Reference 7: Appearance image', 'Reference 8: Motion video',
    ])
  })
})
