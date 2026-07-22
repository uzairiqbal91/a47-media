/**
 * U1 — the workspace-scoped own-storage reference guard (KTD3, AE3).
 *
 * The scenario that matters: a reference URL under a SIBLING workspace's prefix must be
 * rejected. The old studio guard was user-keyed and public-bucket-pinned; this one is keyed to
 * the resolved workspace, and the workspace-id segment is the tenant boundary.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  normalizeOwnStorageReference,
  resolveWorkspaceReference,
  resolveWorkspaceReferences,
  sanitizeAdHocReferencePaths,
  transientAttachmentPath,
} from '../workspace-references'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'

const transientPath = `${WS}/9f3b2c1d-0000-4000-8000-abcdefabcdef.png`
const siblingPath = `${SIBLING}/9f3b2c1d-0000-4000-8000-abcdefabcdef.png`
const brandPath = `${WS}/kit-9/5d41402abc4b2a76b9719d911017c592.jpg`

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

describe('normalizeOwnStorageReference', () => {
  it('parses a public storage URL for an own bucket', () => {
    expect(
      normalizeOwnStorageReference(
        `${SUPABASE}/storage/v1/object/public/${TRANSIENT_ATTACHMENT_BUCKET}/${transientPath}`,
      ),
    ).toEqual({ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: transientPath })
  })

  it('parses a SIGNED storage URL and drops the token', () => {
    expect(
      normalizeOwnStorageReference(
        `${SUPABASE}/storage/v1/object/sign/${BRAND_KIT_BUCKET}/${brandPath}?token=secret-jwt`,
      ),
    ).toEqual({ bucket: BRAND_KIT_BUCKET, path: brandPath })
  })

  it('parses the {bucket}/{path} form', () => {
    expect(normalizeOwnStorageReference(`${TRANSIENT_ATTACHMENT_BUCKET}/${transientPath}`)).toEqual({
      bucket: TRANSIENT_ATTACHMENT_BUCKET,
      path: transientPath,
    })
  })

  it('rejects an external URL', () => {
    expect(normalizeOwnStorageReference('https://i.pinimg.com/originals/ab/cd.jpg')).toBeNull()
  })

  it('rejects an own-host URL for a NON-reference bucket', () => {
    expect(
      normalizeOwnStorageReference(`${SUPABASE}/storage/v1/object/public/ai-generated-images/${transientPath}`),
    ).toBeNull()
  })

  it('rejects another Supabase project host', () => {
    expect(
      normalizeOwnStorageReference(
        `https://other-project.supabase.co/storage/v1/object/public/${TRANSIENT_ATTACHMENT_BUCKET}/${transientPath}`,
      ),
    ).toBeNull()
  })

  it('rejects traversal and single-segment paths', () => {
    expect(normalizeOwnStorageReference(`${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/../${SIBLING}/x.png`)).toBeNull()
    expect(normalizeOwnStorageReference(`${TRANSIENT_ATTACHMENT_BUCKET}/lonely.png`)).toBeNull()
  })

  it('rejects garbage', () => {
    expect(normalizeOwnStorageReference('')).toBeNull()
    expect(normalizeOwnStorageReference('notaurl')).toBeNull()
    expect(normalizeOwnStorageReference('ftp://x/y.png')).toBeNull()
  })
})

describe('resolveWorkspaceReference — the workspace boundary (AE3)', () => {
  it('passes a URL under the ACTING workspace prefix (transient bucket)', () => {
    const r = resolveWorkspaceReference(
      `${SUPABASE}/storage/v1/object/sign/${TRANSIENT_ATTACHMENT_BUCKET}/${transientPath}?token=t`,
      WS,
    )
    expect(r).toEqual({ ok: true, ref: { bucket: TRANSIENT_ATTACHMENT_BUCKET, path: transientPath } })
  })

  it('passes a brand-kit asset under the acting workspace prefix', () => {
    const r = resolveWorkspaceReference(`${BRAND_KIT_BUCKET}/${brandPath}`, WS)
    expect(r).toEqual({ ok: true, ref: { bucket: BRAND_KIT_BUCKET, path: brandPath } })
  })

  it('REJECTS a URL under a SIBLING workspace prefix', () => {
    const r = resolveWorkspaceReference(
      `${SUPABASE}/storage/v1/object/public/${TRANSIENT_ATTACHMENT_BUCKET}/${siblingPath}`,
      WS,
    )
    expect(r).toEqual({ ok: false, reason: 'wrong_workspace' })
  })

  it('rejects a non-own-storage URL', () => {
    expect(resolveWorkspaceReference('https://images.unsplash.com/photo-1.jpg', WS)).toEqual({
      ok: false,
      reason: 'not_own_storage',
    })
  })

  it('rejects malformed input', () => {
    expect(resolveWorkspaceReference('???', WS)).toEqual({ ok: false, reason: 'malformed' })
  })
})

describe('resolveWorkspaceReferences (batch)', () => {
  it('all valid → normalized refs in order', () => {
    const r = resolveWorkspaceReferences(
      [`${TRANSIENT_ATTACHMENT_BUCKET}/${transientPath}`, `${BRAND_KIT_BUCKET}/${brandPath}`],
      WS,
    )
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.refs).toEqual([
        { bucket: TRANSIENT_ATTACHMENT_BUCKET, path: transientPath },
        { bucket: BRAND_KIT_BUCKET, path: brandPath },
      ])
    }
  })

  it('one sibling entry refuses the WHOLE call and names the bad entry', () => {
    const r = resolveWorkspaceReferences(
      [`${TRANSIENT_ATTACHMENT_BUCKET}/${transientPath}`, `${TRANSIENT_ATTACHMENT_BUCKET}/${siblingPath}`],
      WS,
    )
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toBe('wrong_workspace')
      expect(r.bad).toContain(SIBLING)
    }
  })
})

describe('sanitizeAdHocReferencePaths — read-side re-validation of client-writable run metadata', () => {
  it('keeps own-workspace refs, silently drops forged sibling entries', () => {
    const refs = sanitizeAdHocReferencePaths(
      [`${TRANSIENT_ATTACHMENT_BUCKET}/${transientPath}`, `${TRANSIENT_ATTACHMENT_BUCKET}/${siblingPath}`, 42, null],
      WS,
    )
    expect(refs).toEqual([{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: transientPath }])
  })

  it('non-array metadata yields nothing', () => {
    expect(sanitizeAdHocReferencePaths('nope', WS)).toEqual([])
    expect(sanitizeAdHocReferencePaths(undefined, WS)).toEqual([])
  })
})

describe('transientAttachmentPath', () => {
  it('builds {workspaceId}/{uuid}.{ext}', () => {
    const p = transientAttachmentPath(WS, 'PNG')
    expect(p.startsWith(`${WS}/`)).toBe(true)
    expect(p.endsWith('.png')).toBe(true)
    expect(p.split('/')).toHaveLength(2)
    // And it round-trips through the guard for its own workspace.
    expect(resolveWorkspaceReference(`${TRANSIENT_ATTACHMENT_BUCKET}/${p}`, WS)).toEqual({
      ok: true,
      ref: { bucket: TRANSIENT_ATTACHMENT_BUCKET, path: p },
    })
  })
})
