import { describe, expect, it } from 'vitest'
import {
  collectPromptChatReferences,
  extractSuggestedPrompt,
  resolvePromptChatTarget,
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
})
