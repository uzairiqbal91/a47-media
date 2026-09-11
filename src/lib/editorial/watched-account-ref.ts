/**
 * ENG-598 (ENG-594 U4) — "is this a handle we can check?", for either platform.
 *
 * ENG-597 shipped with one parser, `parseInstagramAccountRef`, and the check route called it for
 * every handle. The moment TikTok became addable that route would have refused
 * `tiktok.com/@varietymagazine` with *"Only Instagram accounts can be read this way"* — a refusal
 * that is correct for the agent tool it was written for and nonsense on a screen that just offered
 * TikTok as a choice.
 *
 * So the dispatch lives here and the Instagram arm is the existing, tested parser rather than a
 * second copy of it. The TikTok arm returns the SAME {@link AccountRefRefusal} codes, so
 * `watchedAccountInputRefusal` renders both without a per-platform branch.
 *
 * ── Why a single-video URL is refused by name ──
 *
 * `tiktok.com/@someone/video/123` carries the handle, so it would parse fine — but a client who
 * pasted one meant *that video*, and silently watching the whole account instead is a different
 * thing than they asked for. `instagram.com/p/DAbc123/` is refused for the sharper version of the
 * same reason (it normalises to `@p`, a real stranger's account), and the two screens should behave
 * alike.
 *
 * ── Why `vm.tiktok.com` short links are refused ──
 *
 * They resolve only by following a redirect, which is an outbound request to a URL a client
 * supplied — the shape `lib/net` exists to keep out of casual code paths. Refusing costs the client
 * one copy-paste from the address bar.
 */
import { parseInstagramAccountRef, type AccountRefRefusal } from '@/lib/agent/read-account-posts-service'
import type { WatchedAccountPlatform } from './types'

export type AccountRefResult =
  | { ok: true; handle: string }
  | { ok: false; reason: AccountRefRefusal }

/** TikTok handles: letters, digits, underscore and period. No hyphen — TikTok does not allow one. */
const TIKTOK_HANDLE = /^[a-z0-9._]{1,24}$/

function parseTikTokAccountRef(raw: string): AccountRefResult {
  const value = (raw ?? '').trim()
  if (!value) return { ok: false, reason: 'empty' }

  if (/^https?:\/\//i.test(value)) {
    let parsed: URL
    try {
      parsed = new URL(value)
    } catch {
      return { ok: false, reason: 'not_a_url' }
    }
    const host = parsed.hostname.replace(/\.$/, '').toLowerCase()
    // `vm.` and `vt.` are the share-link hosts; they carry no handle at all, only a redirect id.
    if (/^(?:vm|vt)\.tiktok\.com$/.test(host)) return { ok: false, reason: 'single_post' }
    if (!/^(?:www\.|m\.)?tiktok\.com$/.test(host)) return { ok: false, reason: 'wrong_host' }

    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments.length === 0) return { ok: false, reason: 'site_root' }
    // `/video/123`, `/photo/123`, `/t/XXXX` — one post, not an account.
    if (['video', 'photo', 't', 'tag', 'music', 'discover', 'foryou', 'explore'].includes(segments[0].toLowerCase())) {
      return { ok: false, reason: 'single_post' }
    }
    const first = segments[0].toLowerCase()
    if (!first.startsWith('@')) return { ok: false, reason: 'not_a_handle' }
    // A handle followed by anything is a link to one of that account's posts.
    if (segments.length > 1) return { ok: false, reason: 'single_post' }
    const handle = first.slice(1)
    return TIKTOK_HANDLE.test(handle) ? { ok: true, handle } : { ok: false, reason: 'not_a_handle' }
  }

  const handle = value.replace(/^@+/, '').replace(/\/+$/, '').trim().toLowerCase()
  return TIKTOK_HANDLE.test(handle) ? { ok: true, handle } : { ok: false, reason: 'not_a_handle' }
}

/** The one entry point the check route calls. */
export function parseWatchedAccountRef(raw: string, platform: WatchedAccountPlatform): AccountRefResult {
  if (platform === 'tiktok') return parseTikTokAccountRef(raw)
  const parsed = parseInstagramAccountRef(raw)
  return parsed.ok ? { ok: true, handle: parsed.handle } : { ok: false, reason: parsed.reason }
}
