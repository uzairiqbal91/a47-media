import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CreditBalanceContext } from '@/components/credits/credit-balance-context'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { FREE_VIDEO_MODEL } from '@/lib/usage/free-first-video'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { VideoGeneratorForm } from './VideoGeneratorForm'

vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn() } }))

const freeWeek: UsageSnapshot = { plan: 'free', weeklyLimitCents: 300, usedCents: 0, resetsAt: null, extraCents: 0, isStaff: false }

function renderForm(prefillData: Parameters<typeof VideoGeneratorForm>[0]['prefillData']) {
  return render(
    <CreditBalanceContext.Provider value={{ balance: 300, usage: freeWeek, refresh: vi.fn() }}>
      <VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2} prefillData={prefillData} />
    </CreditBalanceContext.Provider>,
  )
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

describe('ENG-2274: an onboarding starter idea keeps the free-week clip', () => {
  it('a prompt-only prefill (options {}) keeps 768p / 5 s and its price', () => {
    renderForm({ prompt: 'Teh tarik poured from high above', options: {} })
    expect(screen.getByRole('button', { name: '768p' })).toHaveAttribute('aria-pressed', 'true')
    const generate = screen.getByRole('button', { name: /Generate/ })
    expect(generate).toHaveTextContent(dollars(calculateVideoCreditCost(FREE_VIDEO_MODEL, 5, '768p')))
    expect(generate).not.toHaveTextContent('$1.53')
  })

  it('a prefill that names its settings keeps them', () => {
    renderForm({ prompt: 'Again', model: FREE_VIDEO_MODEL, options: { resolution: '480p', duration: 3 } })
    expect(screen.getByRole('button', { name: '480p' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Generate/ })).toHaveTextContent(dollars(calculateVideoCreditCost(FREE_VIDEO_MODEL, 3, '480p')))
  })
})
