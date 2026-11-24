/**
 * Google Analytics 4 (gtag.js) — the one place the measurement ID and the event vocabulary live.
 *
 * The tag itself is rendered by `components/analytics/GoogleAnalytics` and only on the
 * production deployment, so preview links and laptops never report. The browser helpers below
 * push onto `window.dataLayer` unconditionally: when the tag is absent nothing drains the queue,
 * so they are safe to call from any client component.
 */

export const GA_MEASUREMENT_ID = 'G-3SD951GNQR'

/** Server-side switch: the tag renders only on the live a47media.com deployment. */
export function isGoogleAnalyticsEnabled(): boolean {
  return process.env.VERCEL_ENV === 'production'
}

/**
 * Names GA receives. `login`, `sign_up`, `begin_checkout` and `purchase` are GA4's recommended
 * events; the rest are ours. ENG-2252 added the free-to-paid journey: a submit that started
 * (`generate_submitted`), one refused for lack of usage (`generate_refused`), the week used up
 * (`usage_limit_reached`), the plans seen (`view_plans`), then checkout.
 */
export type AnalyticsEventName =
  | 'login'
  | 'sign_up'
  | 'contact_request'
  | 'demo_booked'
  | 'generate_submitted'
  | 'generate_refused'
  | 'usage_limit_reached'
  | 'view_plans'
  | 'begin_checkout'
  | 'purchase'
  | 'checkout_cancelled'

/** Which studio a generation submit went to, from its API path. */
export function generationKindForUrl(url: string): 'image' | 'video' | 'other' {
  if (url.includes('/ai-images')) return 'image'
  if (url.includes('/ai-videos')) return 'video'
  return 'other'
}

/**
 * GA `account_type`: staff, a client, or `blocked` — an account the free-plan gate gave no free
 * usage (a non-Google email domain or a second account on one inbox). Most of those are throwaway
 * sign-ups (ENG-2248), so reports filter on `account_type = client`.
 */
export function analyticsAccountType(isStaff: boolean, freeUsageBlocked = false): 'staff' | 'blocked' | 'client' {
  if (isStaff) return 'staff'
  return freeUsageBlocked ? 'blocked' : 'client'
}

export type AuthEvent = { name: 'login' | 'sign_up'; method: string }

/**
 * The OAuth round trip ends on the server (`/auth/callback`), where nothing can call gtag, so the
 * callback hands the event to the next page in this short-lived cookie. Value: `login:google`.
 */
export const GA_AUTH_EVENT_COOKIE = 'a47_ga_auth'

const NEW_ACCOUNT_WINDOW_MS = 5 * 60 * 1000

/**
 * Classifies a user arriving at the OAuth callback. An account created in the last few minutes
 * is a sign-up; anything older is a login. Email/password accounts return null: the sign-up page
 * already reported them and this callback is only their confirmation link.
 */
export function authEventForUser(
  user: { created_at: string; app_metadata?: { provider?: string } },
  now: number = Date.now(),
): AuthEvent | null {
  const method = user.app_metadata?.provider
  if (!method || method === 'email') return null
  const ageMs = now - new Date(user.created_at).getTime()
  const isNew = Number.isFinite(ageMs) && ageMs >= 0 && ageMs < NEW_ACCOUNT_WINDOW_MS
  return { name: isNew ? 'sign_up' : 'login', method }
}

export function encodeAuthEvent(event: AuthEvent): string {
  return `${event.name}:${event.method}`
}

export function decodeAuthEvent(value: string | undefined): AuthEvent | null {
  if (!value) return null
  const [name, method] = value.split(':')
  if ((name !== 'login' && name !== 'sign_up') || !method) return null
  return { name, method }
}

/**
 * Which "contact us" channel a link opens, or null for an ordinary link. GA's automatic
 * outbound-click tracking ignores `mailto:` entirely and files cal.com under generic clicks,
 * so both are reported by name as `contact_request`.
 */
export function contactMethodForHref(href: string | null | undefined): 'email' | 'cal_link' | null {
  if (!href) return null
  if (href.startsWith('mailto:')) return 'email'
  try {
    const host = new URL(href, 'https://a47media.com').hostname
    if (host === 'cal.com' || host.endsWith('.cal.com')) return 'cal_link'
  } catch {
    // not a URL — an anchor like `#pricing`; fall through
  }
  return null
}

// ---- browser only below ----

declare global {
  interface Window {
    dataLayer?: unknown[]
    /** Set by gtag.js, keyed by measurement id, once the tag has loaded. */
    google_tag_manager?: Record<string, unknown>
  }
}

/**
 * Same shim as the tag snippet. gtag.js only recognises `arguments` objects on the dataLayer —
 * pushing a plain array is silently ignored — so this must stay a `function` using `arguments`.
 */
function gtag(..._args: unknown[]): void {
  window.dataLayer = window.dataLayer ?? []
  window.dataLayer.push(arguments)
}

export function trackEvent(
  name: AnalyticsEventName,
  params: Record<string, string | number | boolean> = {},
): void {
  if (typeof window === 'undefined') return
  gtag('event', name, params)
}

/** How long the tag gets to take the event in, before it is told to send. */
const FLUSH_AFTER_MS = 50
/** How long a page waits before leaving the site, so a phone connection can deliver the event. */
export const LEAVE_WAIT_MS = 800

/**
 * ENG-2252: for an event sent right before leaving the site. On 24 Nov `begin_checkout` never reached GA
 * from a phone that went to Stripe at once, while the same visit's other events did. The tag keeps events
 * for about 5 seconds unless the page is being hidden, so a plain wait sends nothing: the page tells it
 * that it is leaving, then waits for the request to go out. Only when the tag has loaded: with none (a
 * blocker, a preview), nothing is being sent.
 */
export async function trackEventBeforeLeaving(
  name: AnalyticsEventName,
  params: Record<string, string | number | boolean> = {},
): Promise<void> {
  trackEvent(name, params)
  if (typeof window === 'undefined' || !window.google_tag_manager?.[GA_MEASUREMENT_ID]) return
  await new Promise((resolve) => setTimeout(resolve, FLUSH_AFTER_MS))
  window.dispatchEvent(new Event('pagehide'))
  await new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS - FLUSH_AFTER_MS))
}

/**
 * Ties the session to the logged-in account (the Supabase user id — never an email) and labels it
 * staff or client so the team's own usage can be filtered out with one GA comparison.
 */
export function identifyUser(
  userId: string,
  isStaff: boolean,
  account?: { plan: string | null; freeUsageBlocked: boolean },
): void {
  if (typeof window === 'undefined') return
  if (account) {
    gtag('set', 'user_properties', {
      account_type: analyticsAccountType(isStaff, account.freeUsageBlocked),
      plan: account.plan ?? 'unknown',
    })
  } else if (isStaff) {
    gtag('set', 'user_properties', { account_type: 'staff' })
  }
  // A layout that doesn't know the plan or the free-plan gate leaves the properties as they are,
  // so a blocked account opening a workspace page is not relabelled `client`.
  gtag('set', { user_id: userId })
}

/** ENG-2252: after a purchase the layout's plan is stale until the next full load. */
export function setAnalyticsPlan(plan: string): void {
  if (typeof window === 'undefined') return
  gtag('set', 'user_properties', { plan })
}

/**
 * Reports an event at most once per `key` in this browser (a week, a day, a checkout), so a banner
 * that re-renders or a tab revisited does not inflate the count. Only the latest key is kept per
 * event. Blocked storage reports every time.
 */
export function trackEventOnce(
  name: AnalyticsEventName,
  key: string,
  params: Record<string, string | number | boolean> = {},
): void {
  if (typeof window === 'undefined') return
  // One stored value per event name (the last key sent), so storage does not grow day by day.
  const storageKey = `a47-ga-once:${name}`
  try {
    if (window.localStorage.getItem(storageKey) === key) return
    window.localStorage.setItem(storageKey, key)
  } catch {
    // Blocked storage: report anyway.
  }
  trackEvent(name, params)
}
