import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

describe('Next.js server package configuration', () => {
  it('keeps the Vercel OIDC runtime out of the Webpack server bundle', async () => {
    const buildConfig = require('../../next.config.js') as (
      phase: string,
      context: { defaultConfig: Record<string, unknown> },
    ) => Promise<{ serverExternalPackages?: string[] }>

    const config = await buildConfig('phase-production-server', {
      defaultConfig: {},
    })

    expect(config.serverExternalPackages).toContain('@vercel/oidc')
  })
})
