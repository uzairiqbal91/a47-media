import type { ProxiedPageRead } from '@/lib/ingest/proxied-page-read'
import { looksLikeLogoUrl, parseOgImage } from '@/lib/content/source-image'
import { parsePage } from '@/lib/studio/link-reader'
import { fetchPageHtml } from '@/lib/studio/product-size-reader'

/**
 * ENG-1194 — the UGC Ad's product photos, read the way Studio's link reader reads them (product data,
 * gallery, share image): from the page as fetched directly, then once through Apify. A link gets
 * one paid read at most, so a shop the script read already took through Apify is not read again.
 * Never throws.
 */
export async function findProductPhotos(
  pageUrl: string,
  paidRead: ProxiedPageRead | null,
  readThroughApify: (url: string) => Promise<ProxiedPageRead>,
): Promise<string[]> {
  const photos = (html: string, url: string) => {
    // The share image first: the UGC route took only that before, so a shop that worked keeps its photo.
    const share = parseOgImage(html, url)
    const page = parsePage(html, url, pageUrl, '')
    return [...new Set([...(share && !looksLikeLogoUrl(share) ? [share] : []), ...(page.ok ? page.imageUrls : [])])]
  }
  try {
    if (paidRead?.kind === 'page') {
      const found = photos(paidRead.html, paidRead.finalUrl)
      if (found.length) return found
    }
    const direct = await fetchPageHtml(pageUrl)
    const found = direct ? photos(direct.html, direct.url) : []
    if (found.length || paidRead) return found
    const proxied = await readThroughApify(pageUrl)
    return proxied.kind === 'page' ? photos(proxied.html, proxied.finalUrl) : []
  } catch {
    return []
  }
}
