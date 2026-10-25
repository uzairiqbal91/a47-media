import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock DNS so we control what each hostname resolves to (public vs private).
// vi.hoisted defines lookupMock ABOVE the hoisted vi.mock factory so the factory can reference it.
// extractors.ts imports `{ promises as dns } from 'node:dns'` — provide both the named `promises`
// export and a `default` (vitest needs a default for the interop namespace).
const { lookupMock } = vi.hoisted(() => ({ lookupMock: vi.fn() }))
vi.mock('node:dns', () => {
  const promises = { lookup: (host: string, opts?: unknown) => lookupMock(host, opts) }
  return { promises, default: { promises } }
})

import { isPrivateIpAddress, safeFetch, assertUrlSafeToFetch } from '@/lib/net/safe-fetch'

const PUBLIC_IP = '93.184.216.34' // example.com
function resolvesTo(map: Record<string, string>) {
  lookupMock.mockImplementation((host: string) => {
    const ip = map[host]
    if (!ip) return Promise.reject(new Error('ENOTFOUND'))
    return Promise.resolve([{ address: ip, family: ip.includes(':') ? 6 : 4 }])
  })
}

describe('isPrivateIpAddress', () => {
  it('flags private / loopback / link-local / reserved IPv4', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1',
      '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255']) {
      expect(isPrivateIpAddress(ip)).toBe(true)
    }
  })

  it('allows public IPv4', () => {
    for (const ip of ['93.184.216.34', '8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '192.169.0.1']) {
      expect(isPrivateIpAddress(ip)).toBe(false)
    }
  })

  it('flags IPv6 loopback / ULA / link-local / IPv4-mapped', () => {
    for (const ip of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
      expect(isPrivateIpAddress(ip)).toBe(true)
    }
  })

  it('flags NAT64 well-known + local-use prefixes (embed a translatable IPv4)', () => {
    // 64:ff9b::/96 (RFC 6052) and 64:ff9b:1::/48 (RFC 8215): the low bits embed an IPv4 a NAT64
    // gateway would reach (e.g. ::7f00:1 → 127.0.0.1), while presenting as a "public" IPv6.
    for (const ip of ['64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '64:ff9b:1::a0a:a0a']) {
      expect(isPrivateIpAddress(ip)).toBe(true)
    }
  })

  it('allows public IPv6 and fails closed on malformed input', () => {
    expect(isPrivateIpAddress('2606:4700:4700::1111')).toBe(false)
    expect(isPrivateIpAddress('not-an-ip')).toBe(true) // fail closed
    expect(isPrivateIpAddress('999.1.1.1')).toBe(true) // malformed octet → block
  })
})

describe('assertUrlSafeToFetch', () => {
  beforeEach(() => vi.clearAllMocks())

  it('rejects a public hostname that DNS-resolves to a private IP (DNS-based SSRF)', async () => {
    resolvesTo({ 'evil.example': '127.0.0.1' })
    await expect(assertUrlSafeToFetch('http://evil.example/')).rejects.toThrow(/private/i)
  })

  it('rejects a literal private host before DNS (sync guard)', async () => {
    await expect(assertUrlSafeToFetch('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(/private/i)
  })

  it('allows a host that resolves to a public IP', async () => {
    resolvesTo({ 'good.example': PUBLIC_IP })
    await expect(assertUrlSafeToFetch('https://good.example/article')).resolves.toBeUndefined()
  })
})

describe('safeFetch (redirect re-validation)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('blocks a public URL that 302-redirects to an internal IP (TOCTOU)', async () => {
    resolvesTo({ 'good.example': PUBLIC_IP, 'evil.example': '169.254.169.254' })
    const fetchMock = vi.fn(async (u: string, _init?: RequestInit) => {
      if (u.startsWith('https://good.example')) {
        return new Response(null, { status: 302, headers: { location: 'http://evil.example/steal' } })
      }
      // If safeFetch ever reached the internal host, this would 200 — the test asserts it never does.
      return new Response('SECRET', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(safeFetch('https://good.example/', {})).rejects.toThrow(/private/i)
    // The internal hop was blocked BEFORE any fetch to it.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://good.example/')
    vi.unstubAllGlobals()
  })

  it('follows a redirect between two PUBLIC hosts and returns the final response', async () => {
    resolvesTo({ 'a.example': PUBLIC_IP, 'b.example': PUBLIC_IP })
    const fetchMock = vi.fn(async (u: string, _init?: RequestInit) => {
      if (u.startsWith('https://a.example')) {
        return new Response(null, { status: 301, headers: { location: 'https://b.example/final' } })
      }
      return new Response('<html>ok</html>', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await safeFetch('https://a.example/', {})
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<html>ok</html>')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })

  it('uses manual redirect mode (never lets fetch auto-follow)', async () => {
    resolvesTo({ 'good.example': PUBLIC_IP })
    const fetchMock = vi.fn(async (_u: string, _init?: RequestInit) => new Response('ok', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await safeFetch('https://good.example/', { headers: { 'X-Test': '1' } })
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { 'X-Test': '1' } })
    vi.unstubAllGlobals()
  })

  it('with connectTimeIpCheck, blocks a redirect to a non-80/443 port on an INTERMEDIATE hop', async () => {
    // The candidate resolves public and 302s to a public host on :6379 (Redis). The port check must
    // fire on the intermediate hop, BEFORE any connect to that port.
    resolvesTo({ 'good.example': PUBLIC_IP, 'redis.example': PUBLIC_IP })
    const fetchMock = vi.fn(async (u: string, _init?: RequestInit) => {
      if (u.startsWith('https://good.example')) {
        return new Response(null, { status: 302, headers: { location: 'http://redis.example:6379/' } })
      }
      return new Response('SHOULD-NOT-REACH', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      safeFetch('https://good.example/', {}, { connectTimeIpCheck: true }),
    ).rejects.toThrow(/Blocked|port/i)
    // The :6379 hop was never fetched.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://good.example/')
    vi.unstubAllGlobals()
  })

  it('the same non-standard port is ALLOWED for a normal caller (no connectTimeIpCheck) — opt-in only', async () => {
    // Pre-existing callers that fetch non-standard ports must be unaffected: the port restriction is
    // gated on the hostile-URL opt-in, not applied globally.
    resolvesTo({ 'cdn.example': PUBLIC_IP })
    const fetchMock = vi.fn(async (_u: string, _init?: RequestInit) => new Response('ok', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await safeFetch('https://cdn.example:8443/asset', {})
    expect(res.status).toBe(200)
    vi.unstubAllGlobals()
  })

  it('engages the connect-time dispatcher only when connectTimeIpCheck is set', async () => {
    // The DNS-rebinding defense (the load-bearing extra layer) rides on a custom undici dispatcher.
    // Assert it is actually passed to fetch when opted in, and absent otherwise.
    resolvesTo({ 'good.example': PUBLIC_IP })
    const fetchMock = vi.fn(async (_u: string, _init?: RequestInit) => new Response('ok', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await safeFetch('https://good.example/', {}, { connectTimeIpCheck: true })
    expect((fetchMock.mock.calls[0][1] as Record<string, unknown>).dispatcher).toBeTruthy()

    fetchMock.mockClear()
    await safeFetch('https://good.example/', {})
    expect((fetchMock.mock.calls[0][1] as Record<string, unknown>).dispatcher).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('assertHopUrl refuses a redirect target before that hop is fetched', async () => {
    resolvesTo({ 'good.example': PUBLIC_IP, 'evil.example': PUBLIC_IP })
    const fetchMock = vi.fn(async (u: string) => {
      if (u.startsWith('https://good.example')) {
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/x.png' } })
      }
      return new Response('SHOULD-NOT-REACH', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(safeFetch('https://good.example/a.png', {}, {
      assertHopUrl(hop) {
        if (new URL(hop).hostname !== 'good.example') throw new Error('URL is not allowed')
      },
    })).rejects.toThrow(/not allowed/i)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://good.example/a.png')
    vi.unstubAllGlobals()
  })
})

describe('safeFetch: ENG-588 public-link tripwire', () => {
  const STORED = 'https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    resolvesTo({ 'proj.supabase.co': PUBLIC_IP, 'good.example': PUBLIC_IP })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok', { status: 200 })))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('warns (bucket only) when our own stored picture is fetched by its public link, and still fetches it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const res = await safeFetch(STORED, {})
    expect(res.status).toBe(200)
    expect(warn).toHaveBeenCalledWith('[safe-fetch] Mission Control picture fetched by its public link (ENG-588)', { bucket: 'A47' })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('slide-1.png')
  })

  it('stays silent for other links, and while MC_IMAGE_SIGNED_LINKS=0 sends every stored read to its public link', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await safeFetch('https://good.example/a.png', {})
    vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '0')
    await safeFetch(STORED, {})
    expect(warn).not.toHaveBeenCalled()
  })
})
