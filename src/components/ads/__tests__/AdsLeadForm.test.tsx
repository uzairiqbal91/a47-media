/**
 * The /ads "5 free sample ads" form (ENG-1811). It reuses the contact page's server action, so these
 * checks pin what reaches that action, that nothing is sent while a field is missing, and that a
 * failed send is shown rather than swallowed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const sendContactForm = vi.fn()
vi.mock('@/app/(site)/contact/actions', () => ({ sendContactForm: (d: FormData) => sendContactForm(d) }))
vi.mock('@/lib/analytics/gtag', () => ({ trackEvent: vi.fn() }))

import { AdsLeadForm } from '../AdsLeadForm'

function fill({ email = 'maya@glowco.com', store = 'glowco.com', spend = '$10K–$50K', platform = 'TikTok' } = {}) {
  fireEvent.change(screen.getByLabelText('Work email'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('Store or app link'), { target: { value: store } })
  if (spend) fireEvent.change(screen.getByLabelText('Monthly ad spend'), { target: { value: spend } })
  if (platform) fireEvent.click(screen.getByLabelText(platform))
}

beforeEach(() => {
  sendContactForm.mockReset()
})

describe('AdsLeadForm', () => {
  it('sends the lead through the contact action as one email', async () => {
    sendContactForm.mockResolvedValue({ ok: true })
    render(<AdsLeadForm />)
    fill()
    fireEvent.click(screen.getByRole('button', { name: /get my 5 sample ads/i }))

    await waitFor(() => expect(sendContactForm).toHaveBeenCalledTimes(1))
    const data = sendContactForm.mock.calls[0][0] as FormData
    expect(data.get('email')).toBe('maya@glowco.com')
    expect(data.get('about')).toBe('Free sample ads: glowco.com')
    expect(String(data.get('message'))).toContain('Main platform: TikTok')
    expect(String(data.get('message'))).toContain('Monthly ad spend: $10K–$50K')
    expect(await screen.findByText('Request received')).toBeTruthy()
    expect(screen.getByText(/5 ads for glowco\.com/)).toBeTruthy()
  })

  it('sends nothing until every field is answered, and says which one is missing', () => {
    render(<AdsLeadForm />)
    fill({ platform: '' })
    fireEvent.click(screen.getByRole('button', { name: /get my 5 sample ads/i }))
    expect(sendContactForm).not.toHaveBeenCalled()
    expect(screen.getByText('Pick where you advertise most.')).toBeTruthy()
  })

  it('shows the action’s error when the send fails', async () => {
    sendContactForm.mockResolvedValue({ ok: false, error: 'We couldn’t send that just now. Please email andre@a47.ae directly.' })
    render(<AdsLeadForm />)
    fill()
    fireEvent.click(screen.getByRole('button', { name: /get my 5 sample ads/i }))
    expect(await screen.findByText(/couldn’t send that just now/)).toBeTruthy()
    expect(screen.queryByText('Request received')).toBeNull()
  })

  it('passes the honeypot through so the action can drop bots', async () => {
    sendContactForm.mockResolvedValue({ ok: true })
    const { container } = render(<AdsLeadForm />)
    fill()
    fireEvent.change(container.querySelector('input[name="company_website"]')!, { target: { value: 'spam.example' } })
    fireEvent.click(screen.getByRole('button', { name: /get my 5 sample ads/i }))
    await waitFor(() => expect(sendContactForm).toHaveBeenCalled())
    expect((sendContactForm.mock.calls[0][0] as FormData).get('company_website')).toBe('spam.example')
  })
})
