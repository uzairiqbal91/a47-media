import { afterEach, describe, expect, it } from 'vitest'
import { linkedInConnectionType } from '../postforme-client'

describe('linkedInConnectionType', () => {
  const previous = process.env.POSTFORME_LINKEDIN_CONNECTION

  afterEach(() => {
    if (previous === undefined) delete process.env.POSTFORME_LINKEDIN_CONNECTION
    else process.env.POSTFORME_LINKEDIN_CONNECTION = previous
  })

  it('stays on a company-page request when the switch is unset', () => {
    delete process.env.POSTFORME_LINKEDIN_CONNECTION
    expect(linkedInConnectionType()).toBe('organization')
  })

  it('asks for a personal profile only when Preview sets personal', () => {
    process.env.POSTFORME_LINKEDIN_CONNECTION = 'personal'
    expect(linkedInConnectionType()).toBe('personal')
  })
})
