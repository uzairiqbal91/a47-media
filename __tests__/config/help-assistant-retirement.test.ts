import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const sourcePath = (...parts: string[]) => resolve(process.cwd(), 'src', ...parts)

describe('Help chat retirement', () => {
  it('removes the chat route, prompt module, and barrel exports', () => {
    expect(existsSync(sourcePath('app', 'api', 'help', 'chat', 'route.ts'))).toBe(false)
    expect(existsSync(sourcePath('lib', 'ai', 'help-prompts.ts'))).toBe(false)

    const aiIndex = readFileSync(sourcePath('lib', 'ai', 'index.ts'), 'utf8')
    expect(aiIndex).not.toMatch(/buildHelpSystemPrompt|HelpPromptContext/)
  })
})
