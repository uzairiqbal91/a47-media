import { afterEach, describe, expect, it, vi } from 'vitest'
import { MCP_B2C_TOOL_NAMES } from '@/lib/mcp/tool-access'
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import { PLANS } from '@/components/pricing/pricing-content'
import { TOOL_GROUP_NAMES, developerPageMarkdown, toolGroups } from '../developer-guide'
import { MARKDOWN_PATHS, pageMarkdown } from '../page-markdown'
import { llmsTxtHeader, useCases, whenToUseMarkdown } from '../site-guide'

const origin = 'https://a47media.com'

afterEach(() => vi.unstubAllEnvs())

describe('when to use A47 (ENG-2298)', () => {
  it('names the four jobs, each with a link an agent can follow', () => {
    const cases = useCases(origin)
    expect(cases.map((c) => c.title)).toEqual([
      'Make AI video, images and voice',
      'Make video ads for a product or brand',
      'Keep every file on brand',
      'Hire a done-for-you content team',
    ])
    for (const c of cases) expect(c.href.startsWith(`${origin}/`)).toBe(true)
    expect(whenToUseMarkdown(origin)).toContain('A47 is not the right tool for:')
  })

  it('mentions brand setup tools only once brands are open to customers', () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    expect(whenToUseMarkdown(origin)).not.toContain('add_brand')
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(whenToUseMarkdown(origin)).toContain('`add_brand`')
  })

  it('ENG-2304: points agents at the A47 Media API and its OpenAPI document everywhere', () => {
    for (const text of [llmsTxtHeader(origin, { pricing: true }), developerPageMarkdown(origin), pageMarkdown('/', origin)!]) {
      expect(text).toContain('https://a47media.com/openapi.json')
      expect(text).toContain('A47 Media API')
      expect(text).not.toContain('no public REST API')
    }
    expect(llmsTxtHeader(origin, { pricing: true })).toContain('`POST https://a47media.com/api/v1/tools/{tool}`')
    expect(developerPageMarkdown(origin)).toContain('curl -X POST https://a47media.com/api/v1/tools/usage_left')
  })
})

describe('llms.txt header', () => {
  it('follows llmstxt.org: H1 name, blockquote summary, then H2 sections of links', () => {
    const text = llmsTxtHeader(origin, { pricing: true })
    const lines = text.split('\n')
    expect(lines[0]).toBe('# A47 Media')
    expect(lines[2].startsWith('> ')).toBe(true)
    expect(text.match(/^# /gm)).toHaveLength(1)
    const firstH2 = text.indexOf('\n## ')
    expect(text.slice(0, firstH2)).not.toMatch(/^#{2,} /m)
    expect(text).toMatch(/^- \[[^\]]+\]\(https:\/\/a47media\.com\/developers\): /m)
    expect(text).toContain('[Pricing](https://a47media.com/pricing)')
    expect(llmsTxtHeader(origin, { pricing: false })).not.toContain('[Pricing]')
  })
})

describe('developer guide', () => {
  it('groups every customer MCP tool exactly once, and only customer tools', () => {
    const grouped = TOOL_GROUP_NAMES.flatMap((g) => g.names)
    expect(new Set(grouped).size).toBe(grouped.length)
    expect([...grouped].sort()).toEqual(MCP_PUBLIC_TOOLS.map((t) => t.name).sort())
    for (const name of grouped) expect(MCP_B2C_TOOL_NAMES as readonly string[]).toContain(name)
    for (const group of toolGroups()) for (const tool of group.tools) expect(tool.does, tool.name).not.toBe('')
  })

  it('lists the brand tools only once brands are open to customers', () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    expect(developerPageMarkdown(origin)).not.toContain('`add_brand`')
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(developerPageMarkdown(origin)).toContain('`add_brand`')
  })

  it('gives the server URL and the real connect commands', () => {
    const md = developerPageMarkdown(origin)
    expect(md).toContain('Server URL: https://a47media.com/api/mcp')
    expect(md).toContain('`claude mcp add --transport http a47 https://a47media.com/api/mcp --header "Authorization: Bearer $A47_API_KEY"`')
    expect(md).toContain('`codex mcp add a47 --url https://a47media.com/api/mcp --bearer-token-env-var A47_API_KEY`')
  })
})

describe('page Markdown', () => {
  it('prices /pricing from the same plans the page shows', () => {
    const md = pageMarkdown('/pricing', origin)!
    for (const plan of PLANS.filter((p) => p.price > 0)) expect(md).toContain(`**${plan.name}**: $${plan.price} a month`)
    expect(md).toContain('**Free**: Free.')
  })

  it('keeps B2B capitalised', () => {
    expect(pageMarkdown('/', origin)).toContain('for B2B companies')
  })

  it('has no Markdown for pages without a version', () => {
    expect(pageMarkdown('/contact', origin)).toBeNull()
  })
})

describe('review fixes (ENG-2298)', () => {
  it('marks (Markdown) exactly on the pages that have a Markdown version', () => {
    const text = llmsTxtHeader(origin, { pricing: true })
    const marked = [...text.matchAll(/^- \[[^\]]+\]\(https:\/\/a47media\.com([^)]*)\):.*\(Markdown\)$/gm)].map((m) => m[1] || '/')
    expect(marked.sort()).toEqual([...MARKDOWN_PATHS].sort())
  })

  it('calls llms.txt "this file" only inside llms.txt', () => {
    expect(llmsTxtHeader(origin, { pricing: true })).toContain('this file. Setup steps')
    expect(pageMarkdown('/', origin)).not.toContain('this file')
  })

  it('names the right tool to poll for each kind of file, and quotes only non-default video', () => {
    const md = developerPageMarkdown(origin)
    expect(md).toContain('get_video_job_link for a video')
    expect(md).toContain('get_sound_scene_link for a sound scene')
    expect(md).toContain('A prompt-only start_video uses the default video')
    expect(whenToUseMarkdown(origin)).toContain('A prompt-only `start_video` uses the default video')
  })
})
