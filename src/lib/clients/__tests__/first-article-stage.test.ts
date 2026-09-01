import { describe, expect, it } from 'vitest'

import { EXPECTED_AGENT_TOOLS } from '@/lib/agent/tool-registry-types'
import {
  advanceStage,
  stageChecklist,
  FIRST_ARTICLE_STAGE_LABELS,
  type FirstArticleStage,
} from '../first-article-stage'

/**
 * ENG-477 screen 7 — the label on a three-minute wait.
 *
 * Andre: *"I'm not sure if the article here is being written at all... I didn't know: what am I
 * waiting for?"* The rules that make the answer trustworthy are that it only moves on real evidence
 * and never moves backwards.
 */

describe('advanceStage', () => {
  it('moves to researching when the turn starts researching', () => {
    expect(advanceStage('opening', 'tool-call research_topic {"topic":"…"}')).toBe('researching')
  })

  it('moves to writing when the pipeline starts', () => {
    expect(advanceStage('researching', '"toolName":"generate_full_pipeline"')).toBe('writing')
  })

  it('never moves BACKWARDS', () => {
    // The agent may research again after it has started writing. A label that rewound would read as
    // the run going backwards, which is worse than showing the furthest point reached.
    expect(advanceStage('writing', 'research_topic')).toBe('writing')
  })

  it('takes the FURTHEST stage in a chunk carrying two tools', () => {
    expect(advanceStage('opening', 'research_topic … generate_full_pipeline')).toBe('writing')
  })

  it('stays put on a chunk that names no tool', () => {
    expect(advanceStage('researching', 'some ordinary streamed prose')).toBe('researching')
  })

  it('is not moved by a tool that has nothing to do with writing an article', () => {
    // A stray `generate_video` must not relabel the screen — the stage map deliberately covers only
    // the tools on this path.
    expect(advanceStage('researching', 'generate_video')).toBe('researching')
  })
})

describe('the stage map is keyed on real tool names', () => {
  it('every scanned name is a registered agent tool', () => {
    // The guard that makes a rename loud. A stage keyed on a name the registry no longer uses would
    // simply never fire, and the screen would sit on one word again — silently, which is the exact
    // failure this module was written to end.
    const scanned = ['research_topic', 'search_articles', 'generate_full_pipeline', 'review_content']
    for (const name of scanned) {
      expect(EXPECTED_AGENT_TOOLS as readonly string[]).toContain(name)
    }
  })
})

describe('stageChecklist', () => {
  it('marks everything behind as done, the current one as working, the rest as pending', () => {
    expect(stageChecklist('writing').map((e) => e.state)).toEqual([
      'done',
      'done',
      'working',
      'pending',
    ])
  })

  it('labels each stage in the client’s language, not the tool’s', () => {
    const labels = stageChecklist('opening').map((e) => e.label)

    expect(labels).toEqual(Object.values(FIRST_ARTICLE_STAGE_LABELS))
    for (const label of labels) {
      expect(label).not.toMatch(/_/)
    }
  })

  it('has exactly one working entry at every stage', () => {
    for (const stage of Object.keys(FIRST_ARTICLE_STAGE_LABELS) as FirstArticleStage[]) {
      const working = stageChecklist(stage).filter((e) => e.state === 'working')
      expect(working, stage).toHaveLength(1)
    }
  })
})
