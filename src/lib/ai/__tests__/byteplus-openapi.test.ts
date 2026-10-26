import { describe, expect, it, vi } from 'vitest'
import { arkAssetAlreadyGone, arkAssetQuotaFull, BytePlusArkError, decideScanSave, parseVisualValidateCallback, signArkRequest } from '@/lib/ai/byteplus-openapi'

const NOW = new Date('2026-09-22T04:10:34.000Z')

describe('signArkRequest', () => {
  it('signs the same bytes the same way', () => {
    const input = {
      accessKey: 'ak',
      secretKey: 'sk',
      action: 'CreateVisualValidateSession',
      body: '{"CallbackURL":"https://example.test/api/byteplus-assets/callback","ProjectName":"default"}',
      now: NOW,
    }
    const first = signArkRequest(input)
    const second = signArkRequest(input)
    expect(first).toEqual(second)
    expect(first.url).toContain('Action=CreateVisualValidateSession')
    expect(first.url).toContain('Version=2024-01-01')
    expect(first.headers.Authorization).toMatch(/^HMAC-SHA256 Credential=ak\//)
    expect(first.headers['X-Date']).toBe('20260922T041034Z')
  })

  it('changes the signature when the body changes', () => {
    const base = { accessKey: 'ak', secretKey: 'sk', action: 'GetAsset', now: NOW }
    const first = signArkRequest({ ...base, body: '{"Id":"a"}' })
    const second = signArkRequest({ ...base, body: '{"Id":"b"}' })
    expect(first.headers.Authorization).not.toBe(second.headers.Authorization)
  })
})

describe('decideScanSave', () => {
  it('keeps a passed scan waiting until a group id arrives', () => {
    expect(decideScanSave({ passed: true, groupId: null, poll: 0, maxPolls: 36 })).toBe('waiting')
    expect(decideScanSave({ passed: true, groupId: 'group-1', poll: 2, maxPolls: 36 })).toBe('verified')
    expect(decideScanSave({ passed: true, groupId: null, poll: 36, maxPolls: 36 })).toBe('no_group')
    expect(decideScanSave({ passed: false, groupId: null, poll: 0, maxPolls: 36 })).toBe('failed')
  })
})

describe('parseVisualValidateCallback', () => {
  it('accepts only a finished scan that includes the session token', () => {
    const ok = parseVisualValidateCallback(new URLSearchParams('resultCode=10000&bytedToken=tok'))
    expect(ok).toEqual({ ok: true, resultCode: '10000', bytedToken: 'tok' })
    expect(parseVisualValidateCallback(new URLSearchParams('resultCode=10000')).ok).toBe(false)
    expect(parseVisualValidateCallback(new URLSearchParams('resultCode=10001&bytedToken=tok')).ok).toBe(false)
  })
})

describe('arkAssetQuotaFull (ENG-1688)', () => {
  it('reads the production shared-pool refusal as BytePlus being full', () => {
    const err = new BytePlusArkError(
      'QuotaSharedPoolExceeded',
      'Asset quota exceeded: the shared pool for projects without explicit allocation is full',
    )
    expect(arkAssetQuotaFull(err)).toBe(true)
    expect(arkAssetAlreadyGone(err)).toBe(false)
  })

  it('logs an unknown quota code and treats it as an ordinary error', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(arkAssetQuotaFull(new BytePlusArkError('AssetQuotaExceeded', 'too many assets'))).toBe(false)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('AssetQuotaExceeded'))
    warn.mockRestore()
  })

  it('leaves other BytePlus errors and plain errors alone', () => {
    expect(arkAssetQuotaFull(new BytePlusArkError('InvalidParameter', 'bad url'))).toBe(false)
    expect(arkAssetQuotaFull(new Error('QuotaSharedPoolExceeded'))).toBe(false)
  })
})
