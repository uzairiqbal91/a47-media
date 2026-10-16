import { beforeEach, describe, expect, it, vi } from 'vitest'

const reportOpsAlert = vi.fn(async () => ({ outcome: 'inserted', alertId: 'a' }))
vi.mock('./report-ops-alert', () => ({ reportOpsAlert }))

const { reportBrokenVideoAccount } = await import('./report-provider-quota')

describe('reportBrokenVideoAccount (ENG-1331)', () => {
  beforeEach(() => reportOpsAlert.mockClear())

  it('alerts once per provider when our Kling balance is empty', async () => {
    await reportBrokenVideoAccount({} as never, 'Kling submit failed: HTTP 429 code 1102 Account balance not enough')
    expect(reportOpsAlert).toHaveBeenCalledWith({}, expect.objectContaining({ dedupeKey: 'kling', kind: 'provider_quota_exhausted' }))
  })

  it('alerts when a BytePlus model is not switched on', async () => {
    await reportBrokenVideoAccount({} as never, 'Seedance 2.0 submit failed: 404 {"error":{"code":"ModelNotOpen"')
    expect(reportOpsAlert).toHaveBeenCalledWith({}, expect.objectContaining({ dedupeKey: 'byteplus' }))
  })

  it('stays quiet for an ordinary failure', async () => {
    await reportBrokenVideoAccount({} as never, 'The request failed because the output audio may be related to copyright restrictions.')
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })
})
