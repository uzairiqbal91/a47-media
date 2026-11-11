/**
 * ENG-1839. A short chat is offered the tool for that job, or the full list when the job is unclear.
 */
import { describe, expect, it } from 'vitest'
import type { AgentToolName } from '@/lib/agent/tool-registry'
import { offeredToolsForMessage, toolsShownForMessage } from '@/lib/agent/tool-bundle'

const WORKSPACE: AgentToolName[] = [
  'generate_full_pipeline',
  'make_reel',
  'make_slideshow',
  'research_topic',
  'search_articles',
  'search_knowledge',
  'scan_trending',
  'list_content_feed',
  'watch_video',
  'read_social_account',
  'read_social_post',
  'publish_content',
  'ask_operator',
  'complete_task',
]

function workTools(text: string): AgentToolName[] {
  return toolsShownForMessage(text, WORKSPACE).filter(
    (name) => name !== 'ask_operator' && name !== 'complete_task',
  )
}

describe('ENG-1837 tool groups', () => {
  it('shows a greeting no work tools', () => {
    expect(workTools('hi')).toEqual([])
    expect(workTools('thanks')).toEqual([])
  })

  it('shows one maker, with research, for a clear make request', () => {
    // ENG-2052 — the maker needs research_topic's article from the same message.
    expect(workTools('Make a carousel about tea')).toEqual(['research_topic', 'generate_full_pipeline'])
    expect(workTools('Make a reel about the port delay')).toEqual(['research_topic', 'make_reel'])
    expect(workTools('Make a slideshow about the storm')).toEqual(['research_topic', 'make_slideshow'])
    expect(
      workTools('Make one 5-slide Instagram carousel about the Dubai Metro extension to Al Maktoum Airport.'),
    ).toEqual(['research_topic', 'generate_full_pipeline'])
  })

  it('shows one lookup pack', () => {
    expect(workTools('What is trending in shipping?')).toEqual(['scan_trending'])
    expect(workTools('What did we just make?')).toEqual(['list_content_feed'])
    expect(workTools('Watch this https://www.youtube.com/watch?v=abc')).toEqual([
      'watch_video',
      'read_social_account',
      'read_social_post',
    ])
  })

  it('keeps research and trending together, and keeps a mixed job on the full list', () => {
    const research = workTools('Research the port delay and what is trending')
    expect(research).toEqual(['research_topic', 'scan_trending'])
    expect(research).not.toContain('generate_full_pipeline')

    expect(offeredToolsForMessage('Research tea and make a carousel about it')).toBeNull()
    expect(workTools('Research tea and make a carousel about it')).toEqual(
      WORKSPACE.filter((name) => name !== 'ask_operator' && name !== 'complete_task'),
    )
  })

  it('offers publish only as the publish button, and only when the workspace allows it', () => {
    expect(workTools('Post it')).toEqual(['publish_content'])
    const withoutPublish = WORKSPACE.filter((name) => name !== 'publish_content')
    expect(toolsShownForMessage('Post it', withoutPublish)).not.toContain('publish_content')
  })
})
