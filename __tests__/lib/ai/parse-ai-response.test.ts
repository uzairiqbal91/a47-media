/**
 * Tests for `parseAIResponse` in `src/lib/ai/openrouter.ts`.
 *
 * This is the 3-layer JSON extraction every content generator relies on
 * (infographic, carousel, text/audio all call it on the model output). Pins
 * the documented fallback chain: direct parse → strip ```json fences →
 * jsonrepair → null. See CLAUDE.md "JSON extraction".
 */
import { describe, it, expect, vi } from 'vitest'
import { parseAIResponse } from '@/lib/ai/openrouter'

describe('parseAIResponse — Layer 1 (direct JSON)', () => {
  it('parses a clean JSON object', () => {
    expect(parseAIResponse('{"a":1,"b":"two"}')).toEqual({ a: 1, b: 'two' })
  })

  it('parses a clean JSON array', () => {
    expect(parseAIResponse('[1,2,3]')).toEqual([1, 2, 3])
  })

  it('trims surrounding whitespace before parsing', () => {
    expect(parseAIResponse('  \n {"ok":true}\n  ')).toEqual({ ok: true })
  })
})

describe('parseAIResponse — Layer 2 (markdown fences)', () => {
  it('strips a ```json fence', () => {
    const input = '```json\n{"slides":[{"position":1}]}\n```'
    expect(parseAIResponse(input)).toEqual({ slides: [{ position: 1 }] })
  })

  it('strips a bare ``` fence (no language)', () => {
    expect(parseAIResponse('```\n{"x":42}\n```')).toEqual({ x: 42 })
  })

  it('extracts JSON from a fence surrounded by prose', () => {
    const input = 'Sure! Here is your content:\n```json\n{"title":"Hi"}\n```\nHope that helps.'
    expect(parseAIResponse(input)).toEqual({ title: 'Hi' })
  })
})

describe('parseAIResponse — Layer 3 (jsonrepair)', () => {
  it('repairs trailing commas', () => {
    expect(parseAIResponse('{"a":1,"b":2,}')).toEqual({ a: 1, b: 2 })
  })

  it('repairs truncated / unclosed JSON (the carousel maxTokens cutoff case)', () => {
    // jsonrepair closes the dangling structures
    const result = parseAIResponse<{ slides: unknown[] }>('{"slides":[{"position":1},{"position":2}')
    expect(result).not.toBeNull()
    expect(Array.isArray(result!.slides)).toBe(true)
    expect(result!.slides.length).toBe(2)
  })

  // Behavior guard: jsonrepair does NOT strip same-line prose around an object —
  // "{...} and more text" throws and returns null. This is why Layer 2 (markdown
  // fence stripping) is load-bearing: prose-wrapped replies must be fenced to parse.
  it('returns null for an object followed by same-line trailing prose', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(parseAIResponse('{"a":1} and that completes the response')).toBeNull()
    errSpy.mockRestore()
  })
})

describe('parseAIResponse — failure path', () => {
  // Only empty / whitespace-only input makes jsonrepair throw → null.
  it('returns null for an empty string', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(parseAIResponse('')).toBeNull()
    errSpy.mockRestore()
  })

  it('returns null for whitespace-only input', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(parseAIResponse('   \n  ')).toBeNull()
    errSpy.mockRestore()
  })

  // Behavior guard: jsonrepair is aggressive — bare prose is coerced into a JSON
  // *string*, NOT null. Callers must validate the parsed shape (e.g. `.slides`),
  // not rely on a null return to detect a non-JSON model reply.
  it('coerces bare prose into a JSON string rather than returning null', () => {
    expect(parseAIResponse('The model refused to answer.')).toBe('The model refused to answer.')
  })
})
