/**
 * ENG-343 U5 — the WIRE contract, reproduced byte-for-byte.
 *
 * Every other agent suite parses tool input with zod. Production does not. `@ai-sdk/workflow`
 * serializes each tool once with `asSchema(t.inputSchema).jsonSchema`, ships that JSON across the
 * durable step boundary, and validates it there with a bare `new Ajv()` — zod never runs, and
 * refinements are silently absent from what the model is judged against. A rule that lives only in
 * a `superRefine` enforces nothing where the model sees errors, and a suite that only calls
 * `safeParse` cannot tell the difference.
 *
 * So this file uses the SDK's own two lines — `asSchema(...).jsonSchema` and `new Ajv()` — and
 * nothing else. It is the only place that can prove R1, R2 and R6, and the only place that would
 * catch a zod upgrade dropping `.meta()` passthrough (KTD1's stop condition).
 *
 * NOTHING HERE PERSISTS AN ERROR STRING. The SDK's model-facing text embeds the whole rejected
 * input (`Type validation failed: Value: {...}`), which is why R5 records key NAMES only.
 */
import { createRequire } from 'node:module'

import { asSchema, InvalidToolInputError } from 'ai'
import { getErrorMessage } from '@ai-sdk/provider'
import Ajv from 'ajv'
import { describe, expect, it } from 'vitest'

import { AGENT_TOOL_REGISTRY, getAgentToolRegistration } from '@/lib/agent/tool-registry'
import {
  RECORDED_PIPELINE_ACCEPTED,
  RECORDED_PIPELINE_NARROWED,
  RECORDED_PIPELINE_REJECTIONS,
} from './fixtures/eng343-recorded-pipeline-calls'

const require_ = createRequire(import.meta.url)

/** The SDK's serialization line, verbatim. */
function wireSchema(toolName: string): Record<string, unknown> {
  const registration = getAgentToolRegistration(toolName)
  if (!registration) throw new Error(`No registration for ${toolName}`)
  return asSchema(registration.inputSchema).jsonSchema as Record<string, unknown>
}

/** The SDK's validation lines, verbatim: a bare `new Ajv()`, and `errorsText` for the message. */
function compile(schema: Record<string, unknown>) {
  const ajv = new Ajv()
  const validate = ajv.compile(schema)
  return (input: unknown) => {
    const ok = validate(input)
    return { ok, errorText: ok ? '' : ajv.errorsText(validate.errors) }
  }
}

describe('tool schema wire contract', () => {
  it('validates with the SAME ajv release the runtime validates with', () => {
    // The harness is worthless if it drifts from the validator it claims to reproduce. ajv reaches
    // this repo only as a transitive dependency of `@ai-sdk/workflow`; ENG-343 declared it as an
    // exact-version devDependency so the copy under test IS the copy in production.
    const here = require_.resolve('ajv/package.json')
    const runtimeCopy = require_.resolve('ajv/package.json', {
      paths: [require_.resolve('@ai-sdk/workflow/package.json')],
    })
    expect(here).toBe(runtimeCopy)
    expect((require_(here) as { version: string }).version).toBe('8.20.0')
  })

  it('compiles the WHOLE registry on ONE Ajv instance, the way the runtime does', () => {
    // `resolveSerializableTools` creates a single `new Ajv()` and compiles every tool against it in
    // one pass. Compiling each tool on its own instance — which the helper below does, for isolated
    // error text — cannot see a collision between two schemas sharing a key or an `$id`, and a
    // collision there throws once and takes down every tool call in the app, not just its own.
    const ajv = new Ajv()
    expect(() => {
      for (const registration of AGENT_TOOL_REGISTRY) {
        ajv.compile(asSchema(registration.inputSchema).jsonSchema as Record<string, unknown>)
      }
    }).not.toThrow()
  })

  it('compiles EVERY registered tool under a bare new Ajv()', () => {
    // ajv 8 runs in strict mode by default and THROWS at compile time on an unknown or misplaced
    // keyword — `if` with no sibling `then`, `errorMessage`, `discriminator` without the option.
    // A mistake anywhere in the registry takes down every tool call in the app, not just its own,
    // because `resolveSerializableTools` compiles the whole set in one pass.
    for (const registration of AGENT_TOOL_REGISTRY) {
      expect(
        () => compile(asSchema(registration.inputSchema).jsonSchema as Record<string, unknown>),
        registration.name,
      ).not.toThrow()
    }
  })

  it('emits no TOP-LEVEL oneOf/allOf/anyOf beside properties — the shape that took chat down', () => {
    /**
     * 2026-08-19, ~10 minutes of total chat outage in every workspace. `generate_avatar` shipped a
     * top-level `allOf` of two if/thens; Anthropic answered every request with
     * `input_schema does not support oneOf, allOf, or anyOf at the top level` and the turn died on
     * its first step with zero recorded steps. The tool set is sent as ONE payload, so a single bad
     * schema fails every call in the app, not just its own tool's.
     *
     * NOTHING IN THE REPO COULD SEE IT. ajv compiles all of these happily, and ajv is what the
     * suite above reproduces — but the SDK's validator is the SECOND validator a schema has to pass.
     * The model provider validates it first, and is stricter.
     *
     * Probed against the live provider, so this guard is exactly as wide as the real rule and no
     * wider: top-level `if`/`then` PASSES, `if/then/else` PASSES, all three keywords NESTED inside a
     * property PASS, and a bare `{oneOf: […]}` with no sibling `type`/`properties` PASSES — which is
     * why the old discriminated union survived for weeks and read as safe precedent. Only the
     * alongside-`properties` form is rejected. `scripts/check-tool-schemas-against-provider.ts`
     * re-confirms it against the real API on demand.
     */
    for (const registration of AGENT_TOOL_REGISTRY) {
      const schema = asSchema(registration.inputSchema).jsonSchema as Record<string, unknown>
      if (!schema.properties) continue
      for (const keyword of ['oneOf', 'allOf', 'anyOf']) {
        expect(schema[keyword], `${registration.name} has a top-level ${keyword}`).toBeUndefined()
      }
    }
  })

  it('emits no keyword the bundled ajv cannot honour', () => {
    for (const registration of AGENT_TOOL_REGISTRY) {
      const serialized = JSON.stringify(asSchema(registration.inputSchema).jsonSchema)
      // Value-shaped on purpose: `format` is a KEYWORD only when its value is a string
      // (`"format":"uri"`). `list_content_feed` has a legitimate PROPERTY called `format`, whose
      // value is an object — a bare /"format":/ would red on it forever.
      expect(serialized, registration.name).not.toMatch(/"format":"[^"]+"/)
      expect(serialized, registration.name).not.toMatch(/"errorMessage":/)
      expect(serialized, registration.name).not.toMatch(/"discriminator":/)
    }
  })

  describe('generate_full_pipeline', () => {
    it('serializes as ONE readable object, with the conditional intact', () => {
      // This is the pin under KTD1. zod spreads `.meta()` keys verbatim into the serialized schema;
      // if a zod upgrade ever stops doing that, the text→text_kind rule silently stops being
      // enforced where the model is judged, and this assertion is the loud failure that says so.
      const schema = wireSchema('generate_full_pipeline')
      expect(schema.type).toBe('object')
      expect(schema.required).toEqual(expect.arrayContaining(['modality', 'format_description']))
      expect(schema.oneOf).toBeUndefined()
      expect(schema.if).toEqual({
        properties: { modality: { const: 'text' } },
        required: ['modality'],
      })
      expect(schema.then).toEqual({ required: ['text_kind'] })
      const properties = schema.properties as Record<string, { enum?: string[] }>
      expect(properties.modality.enum).toEqual(['text', 'carousel', 'audio', 'image'])
      expect(properties.instructions).toBeDefined()
    })

    it('names text_kind — with no oneOf noise — when a text call omits it (R2)', () => {
      const validate = compile(wireSchema('generate_full_pipeline'))
      const result = validate({ modality: 'text', format_description: 'x' })

      expect(result.ok).toBe(false)
      expect(result.errorText).toContain('text_kind')
      expect(result.errorText).not.toContain('oneOf')
    })

    it('names modality when the model sends the text_kind value there instead', () => {
      const validate = compile(wireSchema('generate_full_pipeline'))
      const result = validate({ modality: 'article', format_description: 'x' })

      expect(result.ok).toBe(false)
      expect(result.errorText).toContain('modality')
    })

    it('names modality — not text_kind — when modality is missing entirely', () => {
      // The `required: ['modality']` inside the `if` is what buys this. Without it the conditional
      // fires vacuously on an absent modality and the model is sent chasing text_kind.
      const validate = compile(wireSchema('generate_full_pipeline'))
      const result = validate({ format_description: 'x' })

      expect(result.ok).toBe(false)
      expect(result.errorText).toContain('modality')
      expect(result.errorText).not.toContain('text_kind')
    })

    it('replays every recorded production rejection (R1)', () => {
      const validate = compile(wireSchema('generate_full_pipeline'))

      for (const recorded of RECORDED_PIPELINE_REJECTIONS) {
        const result = validate(recorded.input)
        if (recorded.namesField === null) {
          expect(result.ok, `${recorded.source}: ${result.errorText}`).toBe(true)
          continue
        }
        expect(result.ok, recorded.source).toBe(false)
        expect(result.errorText, recorded.source).toContain(recorded.namesField)
      }
    })

    it('proves the craft-direction rename is the WHOLE repair for the invented-key calls', () => {
      // Each of these rejected only because the field had a name the schema did not know. If any
      // of them still fails with `instructions`, the affordance was mis-shaped, not just unnamed.
      const validate = compile(wireSchema('generate_full_pipeline'))
      const renamed = RECORDED_PIPELINE_REJECTIONS.filter((call) => call.craftKeyRenamed)

      expect(renamed.length).toBeGreaterThan(0)
      for (const recorded of renamed) {
        expect(recorded.input.instructions).toBeTypeOf('string')
        expect(validate(recorded.input).ok, recorded.source).toBe(true)
      }
    })

    it('still accepts every call the union accepted (R7 — the widening is one-directional)', () => {
      const validate = compile(wireSchema('generate_full_pipeline'))

      for (const call of RECORDED_PIPELINE_ACCEPTED) {
        const result = validate(call)
        expect(result.ok, `${JSON.stringify(call)}: ${result.errorText}`).toBe(true)
      }
    })

    it('rejects the ONE shape R7 was deliberately broken for, and nothing else (ENG-398)', () => {
      // `c4b01a0f` narrowed the schema on 2026-08-20 — the render method stopped being the model's
      // choice — and left no record, so this suite went red against
      // `generate-pipeline-format-intent.test.ts`, which asserted the same removal. Both were right.
      //
      // The exception is asserted rather than merely commented: if someone restores those fields,
      // this fails and they are made to decide, instead of the fixture quietly drifting back. The
      // narrowing is checked in BOTH directions — still rejected here, still absent from the schema
      // over in the format-intent suite.
      const validate = compile(wireSchema('generate_full_pipeline'))

      expect(RECORDED_PIPELINE_NARROWED.length).toBeGreaterThan(0)
      for (const call of RECORDED_PIPELINE_NARROWED) {
        expect(validate(call).ok, `${JSON.stringify(call)} should no longer validate`).toBe(false)
      }

      // The narrowing is exactly those two fields: strip them and the same call validates again, so
      // nothing else about the carousel shape was lost when they went.
      for (const call of RECORDED_PIPELINE_NARROWED) {
        const { carousel_render_method: _m, carousel_image_model: _i, ...rest } = call
        expect(validate(rest).ok, `${JSON.stringify(rest)}: ${validate(rest).errorText}`).toBe(true)
      }
    })

    it('keeps accepting a quoted numeric count, and a bare one', () => {
      const validate = compile(wireSchema('generate_full_pipeline'))
      const base = { modality: 'text', text_kind: 'article', format_description: 'x' }

      expect(validate({ ...base, target_words: '800' }).ok).toBe(true)
      expect(validate({ ...base, target_words: 800 }).ok).toBe(true)
    })

    it('still cannot name an INVENTED key — which is why R5 records one', () => {
      // ajv knows the offending property (`params.additionalProperty`); `errorsText()` throws it
      // away, and we do not own that call. This assertion is not a wish — it pins the exact gap the
      // `tool_input_rejected` event exists to cover, so nobody later "fixes" the record as redundant.
      const validate = compile(wireSchema('generate_full_pipeline'))
      const result = validate({
        modality: 'text',
        text_kind: 'article',
        format_description: 'x',
        angle_instructions: 'punchy',
      })

      expect(result.ok).toBe(false)
      expect(result.errorText).not.toContain('angle_instructions')
    })

    it('enforces the same conditional on the executor path, which DOES run zod', () => {
      const registration = getAgentToolRegistration('generate_full_pipeline')!
      const parsed = registration.inputSchema.safeParse({ modality: 'text', format_description: 'x' })

      expect(parsed.success).toBe(false)
      expect(JSON.stringify(parsed.error?.issues)).toContain('text_kind')
      expect(JSON.stringify(parsed.error?.issues)).toContain('non_article')
    })
  })

  describe('registry legibility pass (R6)', () => {
    it('names `reason` when review_content rejects without one', () => {
      const validate = compile(wireSchema('review_content'))

      expect(validate({ content_output_id: 'c1', action: 'approve' }).ok).toBe(true)
      expect(validate({ content_output_id: 'c1', action: 'reject', reason: 'off-brand' }).ok).toBe(true)
      const result = validate({ content_output_id: 'c1', action: 'reject' })
      expect(result.ok).toBe(false)
      expect(result.errorText).toContain('reason')
    })

    it('names the source-dependent field generate_avatar is missing', () => {
      const validate = compile(wireSchema('generate_avatar'))
      const base = { script: 'Hello there.', voice_slug: 'narrator' }

      expect(validate({ ...base, avatar_source: 'preset', preset_id: 'p1' }).ok).toBe(true)
      expect(validate({ ...base, avatar_source: 'generated', portrait_url: 'https://example.com/p.png' }).ok).toBe(true)

      const preset = validate({ ...base, avatar_source: 'preset' })
      expect(preset.ok).toBe(false)
      expect(preset.errorText).toContain('preset_id')

      const generated = validate({ ...base, avatar_source: 'generated' })
      expect(generated.ok).toBe(false)
      expect(generated.errorText).toContain('portrait_url')
      expect(preset.errorText).not.toContain('portrait_url')
    })

    it('names avatar_source — not a coordinate of one branch — when the source is missing', () => {
      // This is what the NESTED `if`/`then` inside `else` buys. A call that omits `avatar_source`
      // falls into the `else`, and a FLAT `else: { required: ['portrait_url'] }` would answer it
      // with advice about a source it never chose. Nested, the inner `if` does not match either,
      // so the only thing reported is the `avatar_source` the call is actually missing.
      //
      // An earlier revision expressed this as a top-level `allOf` of two if/thens, which reads as
      // equivalent and is not: Anthropic refuses top-level composition keywords and the tool set
      // ships as one payload, so that shape took chat down in every workspace (PR #609, reverted
      // in `81a9f85a`). The guard above is what now catches it.
      const validate = compile(wireSchema('generate_avatar'))
      const result = validate({ script: 'Hello there.', voice_slug: 'narrator' })

      expect(result.ok).toBe(false)
      expect(result.errorText).toContain('avatar_source')
      expect(result.errorText).not.toContain('portrait_url')
      expect(result.errorText).not.toContain('preset_id')
    })

    it('names the missing coordinate on an edit_carousel_image selection', () => {
      const validate = compile(wireSchema('edit_carousel_image'))
      const base = {
        content_output_id: 'c1',
        variant_id: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21',
        slide_number: 2,
        instruction: 'Replace the chart with a photo.',
      }

      expect(validate({ ...base, selection: { type: 'point', x: 10, y: 20 } }).ok).toBe(true)
      expect(validate({ ...base, selection: { type: 'bbox', x1: 1, y1: 2, x2: 3, y2: 4 } }).ok).toBe(true)

      const point = validate({ ...base, selection: { type: 'point', x: 10 } })
      expect(point.ok).toBe(false)
      expect(point.errorText).toContain('y')
      expect(point.errorText).not.toContain('oneOf')

      const bbox = validate({ ...base, selection: { type: 'bbox', x1: 1, y1: 2, x2: 3 } })
      expect(bbox.ok).toBe(false)
      expect(bbox.errorText).toContain('y2')

      // Same reason as generate_avatar's pair: a selection with no `type` must be told about
      // `type`, not sent to fill in the coordinates of a kind it never named.
      const untyped = validate({ ...base, selection: { x: 10, y: 20 } })
      expect(untyped.ok).toBe(false)
      expect(untyped.errorText).toContain('type')
      expect(untyped.errorText).not.toContain('x1')
    })

    it('leaves the bounding-box ordering rule on the executor side, where it already ran', () => {
      // Draft-07 cannot compare two properties, so the wire cannot carry this. It stays a zod
      // refinement — unchanged behaviour, not a new gate.
      const registration = getAgentToolRegistration('edit_carousel_image')!
      const parsed = registration.inputSchema.safeParse({
        content_output_id: 'c1',
        variant_id: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21',
        slide_number: 2,
        instruction: 'Replace the chart with a photo.',
        selection: { type: 'bbox', x1: 9, y1: 9, x2: 1, y2: 1 },
      })

      expect(parsed.success).toBe(false)
      expect(JSON.stringify(parsed.error?.issues)).toContain('positive width and height')
    })

    it('names every publish_content platform in its description', () => {
      const description = getAgentToolRegistration('publish_content')!.description
      for (const platform of ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x']) {
        expect(description).toContain(`"${platform}"`)
      }
    })
  })

  describe('SDK shapes U3 parses', () => {
    it('pins the error-text marker the rejection scan keys on — from getErrorMessage, not .message', () => {
      /**
       * THIS TEST USED TO ASSERT `.message.startsWith(…)` AND THAT IS WHY THE RECORDER SHIPPED
       * BROKEN. The assertion was true and irrelevant: `createInvalidToolResult` does not write
       * `.message` into the tool result, it writes `getErrorMessage(error)`, which stringifies the
       * error and so prepends the class name. The scan's `startsWith` then matched nothing in
       * production while this test stayed green.
       *
       * So the marker is asserted against the same call the SDK makes, and the scan matches with
       * `includes`. The end-to-end proof lives in `workflow-agent-rejection-seam.test.ts`.
       */
      const error = new InvalidToolInputError({
        toolName: 'generate_full_pipeline',
        toolInput: '{}',
        cause: new Error('data must have required property \'text_kind\''),
      })
      const asWritten = getErrorMessage(error)

      expect(asWritten.startsWith('Invalid input for tool ')).toBe(false)
      expect(asWritten).toContain('AI_InvalidToolInputError')
      expect(asWritten).toContain('Invalid input for tool generate_full_pipeline: ')
    })

    it('pins the two failure classes apart, since the message is the only signal', () => {
      // A tool call whose arguments are not valid JSON reaches the messages with its input coerced
      // to `{}` (`part.invalid && typeof part.input !== 'object' ? {} : part.input`), so the SHAPE
      // cannot distinguish "sent nothing" from "sent unparseable text". Only these two class names
      // can — which is why `inputUnparsed` is derived from the text, never from the input.
      const validation = new InvalidToolInputError({
        toolName: 't', toolInput: '{}', cause: new Error('AI_TypeValidationError: Type validation failed'),
      })
      const parseFailure = new InvalidToolInputError({
        toolName: 't', toolInput: '{', cause: new Error('AI_JSONParseError: JSON parsing failed'),
      })

      expect(validation.message).toContain('AI_TypeValidationError')
      expect(parseFailure.message).toContain('AI_JSONParseError')
    })
  })
})
