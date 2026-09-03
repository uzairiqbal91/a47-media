/**
 * ENG-482 — the "leads, not verified stories" panel.
 *
 * This is the ticket's own Done-when item, and it became REQUIRED rather than nice-to-have when the
 * tool moved from staff-only to every workspace: *"A ranked list beside a 'write this' button
 * otherwise reads as the opposite of what it is."*
 *
 * The underlying protection is structural — a scan result carries no `article_id` and no
 * `source_urls`, so nothing in it can be cited or published as verified fact however the screen is
 * read. These tests cover the other half: that the screen does not say something the data
 * contradicts.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ChatMessage, type ChatMessageData } from '@/components/workspace/ChatMessage'

const toolGroup = (data: unknown): ChatMessageData => ({
  id: 'm1',
  role: 'agent',
  messageType: 'tool_group',
  content: '',
  metadata: {
    steps: [{
      toolCallId: 'tc1',
      toolName: 'scan_trending',
      label: 'Reading what people are posting',
      status: 'done',
      result: { success: true, data },
    }],
  },
})

const FOUND = {
  status: 'found',
  platform_label: 'X',
  window_hours: 48,
  window_enforced: true,
  subject_scanned: 'UAE banking and fintech regulation',
  subject_source: 'operator',
  beat: 'banking, fintech',
  off_beat: false,
  topics: [{
    rank: 1,
    topic: 'CBUAE open finance licensing',
    why_trending: 'New participant rules published.',
    traction: 'low',
    discussion_links: ['https://x.com/KhaleejiAPI/status/2095035623539343789'],
  }],
  note: 'Leads, not sources.',
}

describe('the scan panel says what it is', () => {
  it('states leads-not-stories on its face whenever topics are shown', () => {
    render(<ChatMessage message={toolGroup(FOUND)} />)

    expect(screen.getByText(/Leads, not verified stories/i)).toBeInTheDocument()
    expect(screen.getByText(/Nothing here is a source/i)).toBeInTheDocument()
    expect(screen.getByText(/CBUAE open finance licensing/)).toBeInTheDocument()
  })

  /** The word matters: these are not sources and must never be labelled as such. */
  it('labels the post links "chatter", never "sources"', () => {
    render(<ChatMessage message={toolGroup(FOUND)} />)

    expect(screen.getByText('chatter')).toBeInTheDocument()
    expect(screen.queryByText(/^sources$/i)).not.toBeInTheDocument()
  })

  /**
   * The four statuses are different facts about the world. "The platform had nothing" and "topics
   * were found but none could be evidenced" collapsing into one message is the silent-empty failure
   * this whole tool was built to avoid.
   */
  it('tells an honest empty apart from an unverifiable one', () => {
    const nothing = render(<ChatMessage message={toolGroup({
      status: 'nothing_found', platform_label: 'X', window_hours: 48, topics: [],
    })} />)
    expect(screen.getByText(/Nothing was being discussed/i)).toBeInTheDocument()
    nothing.unmount()

    render(<ChatMessage message={toolGroup({
      status: 'uncorroborated', platform_label: 'X', topics: [], discarded_uncorroborated: 5,
    })} />)
    expect(screen.getByText(/could not verify a real post/i)).toBeInTheDocument()
    expect(screen.getByText(/not the same as nothing being discussed/i)).toBeInTheDocument()
  })

  it('shows a platform refusal with its reason, and no leads banner', () => {
    render(<ChatMessage message={toolGroup({
      status: 'platform_unreadable',
      platform_label: 'TikTok',
      topics: [],
      unreadable_reason: 'TikTok cannot be read for story discovery.',
    })} />)

    expect(screen.getByText(/TikTok cannot be read for story discovery/i)).toBeInTheDocument()
    // No topics, so no "leads" banner — there is nothing to mislabel.
    expect(screen.queryByText(/Leads, not verified stories/i)).not.toBeInTheDocument()
  })

  it('says when the beat was scanned, and when the request was off-beat', () => {
    const beatRun = render(<ChatMessage message={toolGroup({
      ...FOUND, subject_source: 'workspace_beat', subject_scanned: 'banking, fintech',
    })} />)
    expect(screen.getByText(/Scanned this brand’s own beat/i)).toBeInTheDocument()
    beatRun.unmount()

    render(<ChatMessage message={toolGroup({ ...FOUND, off_beat: true })} />)
    expect(screen.getByText(/Outside this brand’s usual beat/i)).toBeInTheDocument()
  })

  /** Only X can bound the window server-side; implying freshness we cannot enforce would be a lie. */
  it('warns when the platform cannot be held to a recent window', () => {
    render(<ChatMessage message={toolGroup({
      ...FOUND, platform_label: 'Reddit', window_enforced: false,
    })} />)

    expect(screen.getByText(/cannot be limited to a recent window/i)).toBeInTheDocument()
  })
})
