import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AutomationCard } from './AutomationCard'
import type { AutomationWithRelations } from '@/types/database'
import { adVideoSlotGaveUpMessage } from '@/lib/automation/run-ad'

vi.mock('lucide-react', () => ({
  Trash2: () => null,
  Clock: () => null,
  Play: () => null,
  Loader2: () => null,
  Pencil: () => null,
}))

const giveUp = adVideoSlotGaveUpMessage(2)

function card(overrides: Partial<AutomationWithRelations> = {}): AutomationWithRelations {
  return {
    id: 'auto-1',
    publisher_id: 'user-1',
    client_workspace_id: null,
    name: 'Sole Press · Daily Reel 1',
    status: 'active',
    schedule_type: 'daily',
    schedule_time: '09:00:00',
    timezone: 'UTC',
    selection_criteria: { instruction: 'Make the Reel.' },
    format_spec_id: null,
    lens_id: null,
    output_type: 'ad',
    run_count: 1,
    created_at: '2026-11-22T09:00:00.000Z',
    updated_at: '2026-11-22T09:00:00.000Z',
    ...overrides,
  }
}

describe('AutomationCard ENG-2243 wait note', () => {
  const noop = () => undefined

  it('shows the waiting line while a slot is pending and there is no give-up note', () => {
    render(
      <AutomationCard
        automation={card({ ad_wait_next_at: '2026-11-22T09:06:00.000Z' })}
        onToggle={noop}
        onDelete={noop}
      />,
    )
    expect(screen.getByText(/Waiting for a free video slot/)).toBeTruthy()
  })

  it('ENG-2351: shows why a scheduled run did not start', () => {
    render(
      <AutomationCard
        automation={card({
          last_run_note: 'This ad did not run. It has no product page, so nothing was started.',
        })}
        onToggle={noop}
        onDelete={noop}
      />,
    )
    expect(screen.getByText('This ad did not run. It has no product page, so nothing was started.')).toBeTruthy()
  })

  it('shows the give-up reason even if the wait columns were not cleared', () => {
    render(
      <AutomationCard
        automation={card({
          ad_wait_next_at: '2026-11-22T09:06:00.000Z',
          last_run_note: giveUp,
        })}
        onToggle={noop}
        onDelete={noop}
      />,
    )
    expect(screen.getByText(giveUp)).toBeTruthy()
    expect(screen.queryByText(/Waiting for a free video slot/)).toBeNull()
  })

  it('ENG-2397: story cards show Makes a story video, not Makes a post', () => {
    render(
      <AutomationCard
        automation={card({
          name: 'Daily story series',
          output_type: 'story',
          ad_product_url: null,
          selection_criteria: { instruction: 'Daily character adventures', variety: true },
        })}
        onToggle={noop}
        onDelete={noop}
      />,
    )
    expect(screen.getByText('Makes a story video')).toBeTruthy()
    expect(screen.queryByText('Makes a post')).toBeNull()
    expect(screen.queryByText('Makes an ad')).toBeNull()
  })

  it('ENG-2397: story skip notes surface as did-not-start lines', () => {
    render(
      <AutomationCard
        automation={card({
          output_type: 'story',
          last_run_note: 'This story video did not run. The brand has no usable photos for the characters to appear on screen. Add brand photos first. Nothing was charged.',
        })}
        onToggle={noop}
        onDelete={noop}
      />,
    )
    expect(screen.getByText(/This story video did not run/)).toBeTruthy()
  })
})
