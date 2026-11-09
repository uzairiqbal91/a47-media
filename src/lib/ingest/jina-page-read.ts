/**
 * ENG-1131 — the last reader for a page that refused our server and Apify: Jina Reader's free tier.
 *
 * Free, no account, about 20 requests a minute (Andre, 7 Oct). Measured the same day against fresh
 * Berita Harian articles: 3 of 12 read; the rest came back as Cloudflare's "Just a moment…" page
 * (`httpStatus` 403), which the caller's barrier check refuses like any other. So it is a
 * sometimes-helps last try, never the plan: the publisher's own feed is asked before it.
 *
 * The URL is sent to a third party. That is a public article address the client asked us to read,
 * nothing more.
 */

import { isPrivateFetchTarget, urlSafeToFetch } from '@/lib/net/safe-fetch'
import type { ProxiedPageRead } from './proxied-page-read'

const JINA_READER_BASE = 'https://r.jina.ai/'
/** Our wait for Jina. It is a last try inside the research tool's own budget. */
export const JINA_READ_TIMEOUT_MS = 12_000

interface JinaResponse {
  data?: { url?: unknown; html?: unknown; httpStatus?: unknown; metadata?: Record<string, unknown> | null }
}

/**
 * Where Jina's browser actually LANDED. Not `data.url`: that echoes the address we asked for, even
 * after a redirect off-site (review of PR 1487: `aka.ms/vscode` came back as itself, landing on
 * code.visualstudio.com). The page's own `og:url`, else its canonical link. Null when it names
 * neither — and an unknown landing is refused by the caller, never assumed to be the pasted page.
 */
export function jinaLanding(html: string, metadata: Record<string, unknown> | null | undefined): string | null {
  const og = metadata?.['og:url']
  if (typeof og === 'string' && /^https?:\/\//i.test(og)) return og
  const canonical = /<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i.exec(html)
    ?? /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']canonical["']/i.exec(html)
  return canonical && /^https?:\/\//i.test(canonical[1]) ? canonical[1] : null
}

/** Read one page through Jina Reader. Never throws, never charges. */
export async function readPageThroughJina(pageUrl: string): Promise<ProxiedPageRead> {
  if (await isPrivateFetchTarget(pageUrl)) return { kind: 'refused', httpStatus: null }
  let body: JinaResponse
  try {
    const res = await fetch(`${JINA_READER_BASE}${pageUrl}`, {
      signal: AbortSignal.timeout(JINA_READ_TIMEOUT_MS),
      headers: {
        Accept: 'application/json',
        // The page's own HTML, so the verifier's extraction and barrier check run over it exactly as
        // they do over a direct read.
        'X-Return-Format': 'html',
        'X-Timeout': '10',
      },
    })
    if (!res.ok) {
      // 429 is the free tier's limit; 4xx/5xx from Jina itself say nothing about the page.
      console.warn('[jina-page-read] reader refused', { url: pageUrl, status: res.status })
      return { kind: 'refused', httpStatus: null }
    }
    body = (await res.json()) as JinaResponse
  } catch (err) {
    console.warn('[jina-page-read] read failed', { url: pageUrl, error: err instanceof Error ? err.message : String(err) })
    return { kind: 'refused', httpStatus: null }
  }
  const status = typeof body.data?.httpStatus === 'number' ? body.data.httpStatus : null
  if (status === 404 || status === 410) return { kind: 'not_found' }
  const html = body.data?.html
  if (typeof html !== 'string' || !html || status !== 200) return { kind: 'refused', httpStatus: status }
  const finalUrl = jinaLanding(html, body.data?.metadata)
  if (!finalUrl || !(await urlSafeToFetch(finalUrl))) {
    console.warn('[jina-page-read] page names no public address of its own; landing unknown', { url: pageUrl })
    return { kind: 'refused', httpStatus: status }
  }
  return { kind: 'page', html, finalUrl }
}
