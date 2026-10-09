import { describe, expect, it } from 'vitest'
import {
  collectPromptChatReferences,
  extractSuggestedPrompt,
  resolvePromptChatTarget,
  formatTargetModelLabel,
  formatTargetDirectionSummary,
  buildImproveUserInstruction,
} from './prompt-chat'
import {
  DEFAULT_PROMPT_CHAT_MODEL_ID,
  PROMPT_CHAT_MODELS,
  creditsForPromptChatModel,
} from './prompt-models'

describe('prompt-chat helpers', () => {
  it('holds $1.02 for the Opus-class top tier and $0.57 for standard models (ENG-1142 usage cents)', () => {
    expect(DEFAULT_PROMPT_CHAT_MODEL_ID).toBe('anthropic/claude-opus-5.5')
    expect(creditsForPromptChatModel(DEFAULT_PROMPT_CHAT_MODEL_ID)).toBe(102)
    expect(creditsForPromptChatModel('openai/gpt-6-astra')).toBe(102)
    expect(creditsForPromptChatModel('anthropic/claude-fable-5.1')).toBe(102)
    expect(creditsForPromptChatModel('openai/gpt-6-sol')).toBe(57)
    expect(PROMPT_CHAT_MODELS.length).toBeGreaterThanOrEqual(6)
  })

  it('extracts a trailing PROMPT block', () => {
    expect(
      extractSuggestedPrompt('Sure.\n\nPROMPT:\nA red bicycle in soft daylight'),
    ).toBe('A red bicycle in soft daylight')
    expect(extractSuggestedPrompt('Still need more detail.')).toBeNull()
  })

  it('strips coaching that leaked after the PROMPT trailer', () => {
    expect(
      extractSuggestedPrompt(
        'Improved the motion.\n\nPROMPT:\nA photoreal F1 car at Sepang, drone flyby.\n\nA few things you might want to adjust:\n1. Duration',
      ),
    ).toBe('A photoreal F1 car at Sepang, drone flyby.')
  })

  it('resolves wired image gen as the chat target', () => {
    const nodes = [
      { id: 'p1', data: { kind: 'prompt', modelId: null } },
      { id: 'i1', data: { kind: 'imageGen', modelId: 'gpt-image-2' } },
    ]
    const edges = [{ id: 'e1', source: 'p1', target: 'i1', sourceHandle: 'text', targetHandle: 'text' }]
    expect(resolvePromptChatTarget('p1', nodes, edges)).toEqual({
      kind: 'image',
      modelId: 'gpt-image-2',
      references: [],
    })
  })

  it('collects Seedance-style @Image / @Video tokens from Reference ports', () => {
    const nodes = [
      { id: 'p1', data: { kind: 'prompt', modelId: null } },
      { id: 'v1', data: { kind: 'videoGen', modelId: 'seedance-2-5' } },
      {
        id: 'img',
        data: {
          kind: 'uploadImage',
          modelId: null,
          label: 'car sheet',
          previewUrl: 'https://cdn/car.png',
        },
      },
      {
        id: 'vid',
        data: {
          kind: 'uploadVideo',
          modelId: null,
          label: 'blender motion',
          previewUrl: 'https://cdn/clip.mp4',
        },
      },
    ]
    const edges = [
      { id: 'e-text', source: 'p1', target: 'v1', sourceHandle: 'text', targetHandle: 'text' },
      { id: 'e-ref1', source: 'img', target: 'v1', sourceHandle: 'image', targetHandle: 'ref-1' },
      { id: 'e-ref2', source: 'vid', target: 'v1', sourceHandle: 'video', targetHandle: 'ref-2' },
    ]
    expect(collectPromptChatReferences('v1', nodes, edges)).toEqual([
      {
        token: '@Image 1',
        kind: 'image',
        label: 'car sheet',
        previewUrl: 'https://cdn/car.png',
      },
      {
        token: '@Video 1',
        kind: 'video',
        label: 'blender motion',
        previewUrl: 'https://cdn/clip.mp4',
      },
    ])
    expect(resolvePromptChatTarget('p1', nodes, edges)).toMatchObject({
      kind: 'video',
      modelId: 'seedance-2-5',
      references: [{ token: '@Image 1' }, { token: '@Video 1' }],
    })
  })

  it('passes through downstream gen-node options on resolvePromptChatTarget', () => {
    const nodes = [
      { id: 'p1', data: { kind: 'prompt', modelId: null, text: 'sunset' } },
      {
        id: 'k1',
        data: {
          kind: 'videoGen',
          modelId: 'kling-3-0',
          options: { aspect_ratio: '16:9', duration: 10, generate_audio: true },
        },
      },
    ]
    const edges = [
      { id: 'e1', source: 'p1', target: 'k1', sourceHandle: 'text', targetHandle: 'text' },
    ]
    const target = resolvePromptChatTarget('p1', nodes, edges)
    expect(target).toEqual({
      kind: 'video',
      modelId: 'kling-3-0',
      references: [],
      options: { aspect_ratio: '16:9', duration: 10, generate_audio: true },
    })
  })

  it('collects first-frame and last-frame handles for frame models', () => {
    const nodes = [
      { id: 'u1', data: { kind: 'uploadImage', previewUrl: 'https://cdn/start.jpg', label: 'Opening' } },
      { id: 'u2', data: { kind: 'uploadImage', previewUrl: 'https://cdn/end.jpg' } },
      { id: 'v1', data: { kind: 'videoGen', modelId: 'seedance-2-5-frames' } },
    ]
    const edges = [
      { id: 'e1', source: 'u1', target: 'v1', targetHandle: 'first-frame' },
      { id: 'e2', source: 'u2', target: 'v1', targetHandle: 'last-frame' },
    ]
    const refs = collectPromptChatReferences('v1', nodes as any, edges as any)
    expect(refs).toEqual([
      { token: '@Image 1', kind: 'image', label: 'Opening', previewUrl: 'https://cdn/start.jpg' },
      { token: '@Image 2', kind: 'image', label: 'Last frame', previewUrl: 'https://cdn/end.jpg' },
    ])
  })

  it('formats target model label, direction summary, and user improve instruction', () => {
    const target = {
      kind: 'video' as const,
      modelId: 'kling-3-0',
      references: [{ token: '@Image 1', kind: 'image' as const, label: 'Hero character', previewUrl: null }],
      options: { aspect_ratio: '16:9', duration: 5, camera: 'pan left' },
    }
    expect(formatTargetModelLabel(target)).toBe('Kling 3.0')
    expect(formatTargetDirectionSummary(target)).toContain('Kling 3.0 (video)')
    expect(formatTargetDirectionSummary(target)).toContain('1 ref (@Image 1)')
    expect(formatTargetDirectionSummary(target)).toContain('16:9 · 5s · cam: pan left')

    const instruction = buildImproveUserInstruction(target)
    expect(instruction).toContain('Improve this prompt for Kling 3.0 (video).')
    expect(instruction).toContain('Incorporate the wired references: @Image 1 (Hero character).')
    expect(instruction).toContain('Target settings: aspect ratio 16:9, 5s duration, camera: pan left.')

    const unwired = { kind: 'image' as const, modelId: 'auto', references: [] }
    expect(formatTargetModelLabel(unwired)).toBe('Image')
    expect(formatTargetDirectionSummary(unwired)).toBe('Not wired (generic image coach)')
    expect(buildImproveUserInstruction(unwired)).toBe('Improve this prompt for high-quality image generation.')
  })
})
