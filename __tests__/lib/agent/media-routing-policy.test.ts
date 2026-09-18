import { describe, expect, it } from 'vitest'

import { evaluateMediaRoutingCorpus } from '@/lib/agent/routing/media-routing-evaluation'
import { MEDIA_ROUTING_CORPUS } from '@/lib/agent/routing/media-routing-corpus'
import { evaluateMediaRoute } from '@/lib/agent/routing/media-routing-policy'

describe('evaluateMediaRoute', () => {
  it('keeps a written video script in the text pipeline', () => {
    expect(evaluateMediaRoute({
      subject: 'A 60-second TikTok script about the launch.',
      videoScriptRequested: true,
    })).toMatchObject({
      selectedRoute: 'text',
      toolName: 'generate_full_pipeline',
      toolModality: 'text',
      clarificationRequired: false,
      reasonCodes: ['written_video_script_requested', 'written_content_requested'],
    })
  })

  it('sends an actual video to generate_video', () => {
    expect(evaluateMediaRoute({
      subject: 'A finished launch video.',
      actualVideoRequested: true,
    })).toMatchObject({
      selectedRoute: 'video',
      toolName: 'generate_video',
      toolModality: null,
      clarificationRequired: false,
      reasonCodes: ['actual_video_requested'],
    })
  })

  it('uses slide count as a carousel signal', () => {
    expect(evaluateMediaRoute({
      subject: 'Explain the announcement.',
      targetSlides: 7,
    })).toMatchObject({
      selectedRoute: 'carousel',
      toolName: 'generate_full_pipeline',
      toolModality: 'carousel',
    })
  })

  it('asks for clarification when media signals conflict', () => {
    expect(evaluateMediaRoute({
      subject: 'Explain the announcement.',
      multiSlideRequested: true,
      singleGraphicRequested: true,
    })).toMatchObject({
      selectedRoute: null,
      toolName: null,
      clarificationRequired: true,
      reasonCodes: ['conflicting_media_signals'],
    })
  })
})

describe('media routing corpus', () => {
  it('passes the checked-in baseline corpus', () => {
    const report = evaluateMediaRoutingCorpus(MEDIA_ROUTING_CORPUS)

    expect(report).toMatchObject({
      total: 19,
      passed: 19,
      failed: 0,
      routeAccuracy: 1,
      toolAccuracy: 1,
      clarificationAccuracy: 1,
      reasonCodeAccuracy: 1,
      highConfidenceWrongRouteRate: 0,
    })
    expect(report.accuracyByTag).toMatchObject({
      clear: 1,
      ambiguous: 1,
      follow_up: 1,
      format_confusion: 1,
      reference_asset: 1,
    })
  })
})
