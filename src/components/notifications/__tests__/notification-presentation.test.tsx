/**
 * ENG-533 (ENG-529 U3) — the notification deep link has a reader, on BOTH surfaces.
 *
 * `notifyRoutine` writes `preview_data.href` and D7 makes the bell the morning card's ONLY delivery
 * channel: no WhatsApp, no email. Before this unit neither `NotificationBell` nor
 * `/dashboard/notifications` read that key at all, which is the exact shape of `?prompt=first-piece`
 * — a link stored on the row and rendered by nothing.
 *
 * So the first block asserts the WIRING: both surfaces import the one resolver, and neither has
 * kept a private icon switch that a new type would fall through.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  NotificationIcon,
  notificationHref,
  notificationTone,
} from '../notification-presentation'
import { EDITORIAL_NOTIFICATION_TYPES } from '@/lib/editorial/types'

const SRC = join(process.cwd(), 'src')
const read = (relative: string) => readFileSync(join(SRC, relative), 'utf8')

describe('both notification surfaces read the same href', () => {
  it('the bell imports the resolver and renders it as the item’s link', () => {
    const bell = read('components/notifications/NotificationBell.tsx')

    expect(bell).toContain('notificationHref')
    // Imported AND invoked. An import alone satisfies a grep and does nothing at runtime — the
    // failure `first-piece-param-has-a-reader` was written for.
    expect(bell).toMatch(/href=\{notificationHref\(notification\)\}/)
  })

  it('the /dashboard/notifications list renders the same href from the same resolver', () => {
    const page = read('app/dashboard/notifications/page.tsx')

    expect(page).toContain('notificationHref')
    expect(page).toMatch(/href=\{notificationHref\(notification\) as string\}/)
  })

  it('neither surface kept a private icon switch a new type would fall through', () => {
    // Two copies is how a type gets an icon in the dropdown and the default circle on the page it
    // links to. Asserted as the absence of the OLD function name plus the presence of the shared
    // component, so deleting the shared one cannot leave this green.
    for (const file of [
      'components/notifications/NotificationBell.tsx',
      'app/dashboard/notifications/page.tsx',
    ]) {
      const source = read(file)
      expect(source).not.toContain('getNotificationIcon')
      expect(source).toMatch(/<NotificationIcon\s/)
    }
  })
})

describe('the href is validated, not trusted', () => {
  const withHref = (href: unknown) =>
    ({ preview_data: { href } }) as unknown as Parameters<typeof notificationHref>[0]

  it('accepts a same-origin absolute path', () => {
    expect(notificationHref(withHref('/w/ws-1/today'))).toBe('/w/ws-1/today')
    expect(notificationHref(withHref('/w/ws-1/today?date=2026-09-05'))).toBe(
      '/w/ws-1/today?date=2026-09-05',
    )
  })

  it('refuses a protocol-relative URL, which a browser reads as another origin', () => {
    expect(notificationHref(withHref('//evil.example/steal'))).toBeNull()
  })

  it('refuses an absolute URL and a javascript: scheme', () => {
    expect(notificationHref(withHref('https://evil.example'))).toBeNull()
    // A notification is a thing a client taps without reading it.
    expect(notificationHref(withHref('javascript:alert(1)'))).toBeNull()
  })

  it('refuses a bare relative path, which resolves against whatever page is open', () => {
    expect(notificationHref(withHref('w/ws-1/today'))).toBeNull()
  })

  it('refuses a missing, empty or non-string href', () => {
    expect(notificationHref(withHref(undefined))).toBeNull()
    expect(notificationHref(withHref(''))).toBeNull()
    expect(notificationHref(withHref(42))).toBeNull()
    expect(notificationHref({ preview_data: null })).toBeNull()
  })
})

describe('the four routine types have icons of their own', () => {
  it('every ENG-529 notification type resolves to a tone that is not the fallback for all of them', () => {
    const tones = EDITORIAL_NOTIFICATION_TYPES.map(notificationTone)
    expect(tones).toEqual(['attention', 'positive', 'attention', 'neutral'])
  })

  it('a held card is ATTENTION, never a failure', () => {
    // A held piece is not a failure and not a cancellation — it is waiting for a person to say yes.
    // A red cross beside it would tell a client something went wrong when the safeguard worked.
    expect(notificationTone('morning_card_held')).toBe('attention')
    expect(notificationTone('automation_failed')).toBe('negative')
  })

  it('renders at both sizes the two surfaces draw', () => {
    const small = render(<NotificationIcon type="morning_card_ready" />)
    expect(small.container.querySelector('.w-8')).toBeTruthy()

    const large = render(<NotificationIcon type="morning_card_ready" size="lg" />)
    expect(large.container.querySelector('.w-10')).toBeTruthy()
  })

  it('an unknown type still draws something rather than nothing', () => {
    const { container } = render(<NotificationIcon type="a_type_nobody_has_added_yet" />)
    expect(container.querySelector('svg')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
