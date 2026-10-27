import { describe, expect, it } from 'vitest'

import { pickPostizIntegration } from '../postiz-connect'

const scope = { publisherId: 'owner-1', workspaceId: 'ws-1', platform: 'instagram' }

describe('pickPostizIntegration', () => {
  it('reuses an integration already bound to this workspace', () => {
    const picked = pickPostizIntegration(
      [{ id: 'int-1', identifier: 'instagram', profile: 'acme' }],
      [{ postforme_account_id: 'int-1', publisher_id: 'owner-1', client_workspace_id: 'ws-1' }],
      scope,
      ['int-1'],
    )
    expect(picked).toEqual({ ok: true, integrationId: 'int-1', username: 'acme' })
  })

  it('binds the one channel that appeared after connect started', () => {
    const picked = pickPostizIntegration(
      [
        { id: 'taken', identifier: 'instagram', profile: 'other' },
        { id: 'free', identifier: 'instagram-standalone', profile: 'ours' },
      ],
      [{ postforme_account_id: 'taken', publisher_id: 'other-owner', client_workspace_id: 'ws-2' }],
      scope,
      ['taken'],
    )
    expect(picked).toEqual({ ok: true, integrationId: 'free', username: 'ours' })
  })

  it('does not bind a channel that was already on the org', () => {
    const picked = pickPostizIntegration(
      [{ id: 'old', identifier: 'instagram', profile: 'already' }],
      [],
      scope,
      ['old'],
    )
    expect(picked).toEqual({ ok: false, error: 'no_account_found' })
  })

  it('refuses when two new channels match', () => {
    const picked = pickPostizIntegration(
      [
        { id: 'a', identifier: 'instagram' },
        { id: 'b', identifier: 'instagram-standalone' },
      ],
      [],
      scope,
      [],
    )
    expect(picked).toEqual({ ok: false, error: 'choose_one' })
  })

  it('refuses to steal a channel already bound elsewhere', () => {
    const picked = pickPostizIntegration(
      [{ id: 'taken', identifier: 'instagram' }],
      [{ postforme_account_id: 'taken', publisher_id: 'other', client_workspace_id: 'ws-9' }],
      scope,
      [],
    )
    expect(picked).toEqual({ ok: false, error: 'already_bound_elsewhere' })
  })
})
