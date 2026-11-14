/**
 * ENG-1900. A message on MCP is offered the same group as Mission Control,
 * and only names already in the list passed in.
 */
import { describe, expect, it } from 'vitest'
import { filterMcpToolsForActor } from '@/lib/mcp/tool-access'
import { mcpToolsForMessage } from '@/lib/mcp/tool-groups'

const REGISTERED = [
  'start_video',
  'plan_ad',
  'watch_video',
  'read_social_account',
  'read_social_post',
  'scan_trending',
  'research_topic',
  'generate_full_pipeline',
  'make_reel',
  'make_slideshow',
  'publish_content',
]

const AD_TOOLS = [
  'list_ad_templates',
  'plan_ad',
  'make_ad',
  'resize_ad',
  'my_brand',
  'check_ad',
  'research_ad',
  'search_ad_library',
  'setup_brand_from_store',
  'start_image',
  'read_attachment',
]

describe('ENG-1900 MCP tool groups', () => {
  it('offers a greeting no tools', () => {
    expect(mcpToolsForMessage('hi', REGISTERED)).toEqual([])
    expect(mcpToolsForMessage('thanks', REGISTERED)).toEqual([])
  })

  it('offers one maker, with research, for a clear make request', () => {
    // ENG-2052 — the maker needs research_topic's article from the same message.
    expect(mcpToolsForMessage('Make a carousel about tea', REGISTERED)).toEqual([
      'research_topic',
      'generate_full_pipeline',
    ])
    expect(mcpToolsForMessage('Make a reel about the port delay', REGISTERED)).toEqual([
      'research_topic',
      'make_reel',
    ])
    expect(mcpToolsForMessage('Make a slideshow about the storm', REGISTERED)).toEqual([
      'research_topic',
      'make_slideshow',
    ])
  })

  it('offers one lookup pack', () => {
    expect(mcpToolsForMessage('What is trending in shipping?', REGISTERED)).toEqual([
      'scan_trending',
    ])
    expect(mcpToolsForMessage('Watch this https://www.youtube.com/watch?v=abc', REGISTERED)).toEqual([
      'watch_video',
      'read_social_account',
      'read_social_post',
    ])
    expect(mcpToolsForMessage('Research the port delay and what is trending', REGISTERED)).toEqual([
      'research_topic',
      'scan_trending',
    ])
  })

  it('ENG-2034: never hides get_watch_result behind a group, but a greeting still lists nothing', () => {
    // Compared with the group itself, so a group that gains or loses a tool (ENG-2052 added
    // research_topic to "make a carousel") does not break this test: it only checks the follow-up.
    const withWatchResult = [...REGISTERED, 'get_watch_result']
    for (const message of ['Make a carousel about tea', 'Watch this https://www.youtube.com/watch?v=abc']) {
      const group = mcpToolsForMessage(message, REGISTERED)
      expect(group.length).toBeGreaterThan(0)
      expect(group).not.toContain('get_watch_result')
      expect(mcpToolsForMessage(message, withWatchResult)).toEqual([...group, 'get_watch_result'])
    }
    expect(mcpToolsForMessage('hi', withWatchResult)).toEqual([])
    const withWorkspaces = [...REGISTERED, 'list_workspaces']
    expect(mcpToolsForMessage('Make a carousel about tea', withWorkspaces)).toEqual([
      ...mcpToolsForMessage('Make a carousel about tea', REGISTERED),
      'list_workspaces',
    ])
    // Only when the caller may use it: a B2C list without it stays without it.
    expect(mcpToolsForMessage('Make a carousel about tea', REGISTERED)).not.toContain('get_watch_result')
  })

  it('keeps an unclear message on the full registered list', () => {
    expect(mcpToolsForMessage('Research tea and make a carousel about it', REGISTERED)).toEqual(
      REGISTERED,
    )
  })

  it('offers publish only when that tool is registered', () => {
    expect(mcpToolsForMessage('Post it', REGISTERED)).toEqual(['publish_content'])
    const withoutPublish = REGISTERED.filter((name) => name !== 'publish_content')
    expect(mcpToolsForMessage('Post it', withoutPublish)).toEqual([])
  })

  it('drops a maker the server has not registered', () => {
    const withoutCarousel = REGISTERED.filter((name) => name !== 'generate_full_pipeline')
    expect(mcpToolsForMessage('Make a carousel about tea', withoutCarousel)).toEqual(['research_topic'])
  })

  it('offers the ads group and never a tool that was not already allowed', () => {
    const b2c = filterMcpToolsForActor(AD_TOOLS.map((name) => ({ name })), { role: 'b2c' })
      .map((tool) => tool.name)
    expect(mcpToolsForMessage('Make an ad for this tea', b2c)).toEqual([
      'make_ad',
      'resize_ad',
      'my_brand',
      'check_ad',
      'plan_ad',
      'list_ad_templates',
    ])

    const staff = filterMcpToolsForActor(AD_TOOLS.map((name) => ({ name })), { role: 'staff' })
      .map((tool) => tool.name)
    expect(mcpToolsForMessage('Make an ad for this tea', staff)).toEqual([
      'make_ad',
      'resize_ad',
      'my_brand',
      'check_ad',
      'plan_ad',
      'list_ad_templates',
      'research_ad',
      'search_ad_library',
    ])
    expect(mcpToolsForMessage('Show my brand', staff)).not.toContain('setup_brand_from_store')
    expect(mcpToolsForMessage('Show my brand', staff)).not.toContain('read_attachment')
    expect(mcpToolsForMessage('Show my brand', staff)).not.toContain('start_image')
  })

  it('keeps the full allowed list when an ad ask is mixed with another job', () => {
    const allowed = ['make_ad', 'plan_ad', 'generate_full_pipeline', 'start_image']
    expect(mcpToolsForMessage('Make a carousel and an ad', allowed)).toEqual(allowed)
  })

  it('keeps usage_left with the account tools and out of the ads group', () => {
    const allowed = ['make_ad', 'my_brand', 'usage_left', 'start_image']
    expect(mcpToolsForMessage('Make an ad for this tea', allowed)).toEqual(['make_ad', 'my_brand'])
    expect(mcpToolsForMessage('How much usage do I have left?', allowed)).toEqual(allowed)
  })
})
