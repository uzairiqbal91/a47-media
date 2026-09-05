import { describe, expect, it } from 'vitest'

import { footageRequestFrom } from '../clip-reel-port'

/**
 * ENG-534 — the translation between the STORED footage on a plan item and the clearance gate's
 * REQUEST shape.
 *
 * Everything here is a refusal or a route to `resolveFootageForPick`. Nothing in this file decides
 * whether a clip may be used: that is the gate's job, and the whole point of routing a permalink
 * through `postUrl` rather than `supplied` is that the gate re-checks clearance on the way.
 */

describe('footage on a plan item, as a clearance request', () => {
  it('asks by permalink for a candidate the morning run found', () => {
    expect(
      footageRequestFrom({
        status: 'candidate',
        source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/',
        source_account: 'gulfnews',
      }),
    ).toEqual({ ok: true, postUrl: 'https://www.instagram.com/gulfnews/reel/abc/' })
  })

  it('REFUSES an unlicensed clip for free, before any actor run', () => {
    // The state the playbook's hard limit exists for: we have a clip and we may not use it. "We have
    // a clip" and "we may use this clip" are different facts, which is why the column is an enum.
    const result = footageRequestFrom({
      status: 'unlicensed',
      source_post_url: 'https://www.instagram.com/someoneelse/reel/xyz/',
    })
    expect(result).toMatchObject({ ok: false })
    expect(result.ok === false && result.reason).toContain('no recorded permission')
  })

  it('refuses when there is no clip at all', () => {
    expect(footageRequestFrom({ status: 'none' }).ok).toBe(false)
    expect(footageRequestFrom(null).ok).toBe(false)
    expect(footageRequestFrom({ status: 'candidate', source_post_url: '  ' }).ok).toBe(false)
  })

  it('routes a PASTED permalink through the gate rather than trusting the paste', () => {
    // A human's paste is their licence decision, but the credit still has to name someone — and the
    // handle is in the permalink, so the gate can read it.
    expect(
      footageRequestFrom({
        status: 'supplied',
        clip_url: 'https://www.instagram.com/p/DXYZ123/',
        supplied_by: '33333333-3333-4333-8333-333333333333',
      }),
    ).toEqual({ ok: true, postUrl: 'https://www.instagram.com/p/DXYZ123/' })
  })

  it('accepts a supplied media file only when it says whose it is', () => {
    const credited = footageRequestFrom({
      status: 'supplied',
      clip_url: 'https://cdn.example.com/clip.mp4',
      source_account: 'gulfnews',
      source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/',
    })
    expect(credited).toMatchObject({
      ok: true,
      supplied: { clipUrl: 'https://cdn.example.com/clip.mp4', ownerHandle: 'gulfnews' },
    })

    // ⚠ The measured gap: `supplyItemFootage` replaces the footage object wholesale and its input
    // carries no owner handle, so a supplied direct URL arrives with nothing to credit. Refused with
    // a sentence the client can act on — the piece is still made, as a carousel.
    const uncreditable = footageRequestFrom({
      status: 'supplied',
      clip_url: 'https://cdn.example.com/clip.mp4',
    })
    expect(uncreditable).toMatchObject({ ok: false })
    expect(uncreditable.ok === false && uncreditable.reason).toContain('whose it is')
  })

  it('refuses an upload that has only a storage path', () => {
    const result = footageRequestFrom({
      status: 'supplied',
      clip_storage_path: 'workspace/clip.mp4',
      clip_url: null,
    })
    expect(result).toMatchObject({ ok: false })
    expect(result.ok === false && result.reason).toContain('finished uploading')
  })

  it('does not mistake a look-alike host for Instagram', () => {
    // `instagram.com.evil.test` must not take the permalink branch, where the gate would read a
    // handle out of a path an attacker chose.
    const result = footageRequestFrom({
      status: 'supplied',
      clip_url: 'https://instagram.com.evil.test/gulfnews/reel/abc/',
      source_account: 'gulfnews',
    })
    expect(result).toMatchObject({ ok: true, supplied: { ownerHandle: 'gulfnews' } })
    expect(result.ok === true && result.postUrl).toBeUndefined()
  })
})
