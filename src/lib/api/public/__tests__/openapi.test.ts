/**
 * @vitest-environment node
 */
import Ajv2020 from 'ajv/dist/2020'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET as getJson } from '@/app/openapi.json/route'
import { GET as getYaml } from '@/app/api/openapi.yaml/route'
import { buildOpenApi, toolSpends } from '../openapi'
import { API_TOOL_NAMES, BRAND_API_TOOL_NAMES, apiToolLine } from '../tools'

const ORIGIN = 'https://a47media.com'
type Doc = Record<string, any>

function operations(doc: Doc): [string, Doc][] {
  return Object.entries(doc.paths as Record<string, Doc>).flatMap(([path, item]) =>
    Object.entries(item).map(([method, op]) => [`${method.toUpperCase()} ${path}`, op as Doc] as [string, Doc]),
  )
}

/** Every "$ref" in the document points at something that exists. */
function refs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((item) => refs(item, out))
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') out.push(value)
      else refs(value, out)
    }
  }
  return out
}

function resolve(doc: Doc, ref: string): unknown {
  return ref.replace(/^#\//, '').split('/').reduce<any>((node, part) => node?.[part], doc)
}

afterEach(() => vi.unstubAllEnvs())

describe('OpenAPI document (ENG-2304)', () => {
  const doc = buildOpenApi(ORIGIN) as Doc

  it('has the OpenAPI 3.1 required fields, a server on this origin and docs', () => {
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.info.title).toBe('A47 Media API')
    expect(doc.info.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(doc.info.description.length).toBeGreaterThan(100)
    expect(doc.servers).toEqual([{ url: ORIGIN, description: 'A47 Media' }])
    expect(doc.externalDocs.url).toBe(`${ORIGIN}/developers#api`)
    for (const path of Object.keys(doc.paths)) expect(path.startsWith('/')).toBe(true)
  })

  it('gives every operation a unique, function-calling-safe operationId, a description and typed schemas', () => {
    const ops = operations(doc)
    expect(ops.length).toBe(API_TOOL_NAMES.length)
    const ids = ops.map(([, op]) => op.operationId)
    expect(new Set(ids).size).toBe(ids.length)
    for (const [where, op] of ops) {
      expect(op.operationId, where).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
      expect(op.summary, where).toBeTruthy()
      expect(op.description.length, where).toBeGreaterThan(20)
      expect(op.description.startsWith(apiToolLine(op.operationId)), where).toBe(true)
      const body = op.requestBody.content['application/json'].schema
      expect(body.type, where).toBe('object')
      expect(body.$schema, where).toBeUndefined()
      expect(op.responses['200'].content['application/json'].schema.$ref).toBe('#/components/schemas/ToolResult')
      for (const code of ['400', '401', '403', '422', '429', '502']) expect(op.responses[code], `${where} ${code}`).toBeDefined()
    }
  })

  it('every request and component schema compiles as JSON Schema 2020-12 (the OpenAPI 3.1 dialect)', () => {
    const ajv = new Ajv2020({ strict: false, validateFormats: false })
    for (const [name, schema] of Object.entries(doc.components.schemas as Record<string, object>)) ajv.addSchema(schema, `#/components/schemas/${name}`)
    for (const [where, op] of operations(doc)) {
      expect(() => ajv.compile(op.requestBody.content['application/json'].schema), where).not.toThrow()
    }
    const validateError = ajv.getSchema('#/components/schemas/Error')!
    expect(validateError({ error: { code: 'rate_limited', message: 'm', hint: 'h', docs: `${ORIGIN}/developers#api` } })).toBe(true)
    expect(validateError({ error: { code: 'made_up', message: 'm', hint: 'h', docs: 'x' } })).toBe(false)
  })

  it('resolves every $ref and declares every security scheme and tag it uses', () => {
    for (const ref of refs(doc)) expect(resolve(doc, ref), ref).toBeDefined()
    const schemes = Object.keys(doc.components.securitySchemes)
    const tags = doc.tags.map((tag: Doc) => tag.name)
    for (const [where, op] of operations(doc)) {
      for (const requirement of op.security) for (const scheme of Object.keys(requirement)) expect(schemes, where).toContain(scheme)
      for (const tag of op.tags) expect(tags, where).toContain(tag)
    }
  })

  it('asks for media:write on tools that spend, as the MCP does', () => {
    const ops = Object.fromEntries(operations(doc).map(([, op]) => [op.operationId, op]))
    expect(toolSpends('start_video')).toBe(true)
    expect(toolSpends('usage_left')).toBe(false)
    expect(ops.start_video.security).toContainEqual({ oauth2: ['media:read', 'media:write'] })
    expect(ops.usage_left.security).toContainEqual({ oauth2: ['media:read'] })
    // plan_ad spends only when it confirms an enhance; it still needs media:write then.
    expect(ops.plan_ad.security).toContainEqual({ oauth2: ['media:read', 'media:write'] })
  })

  it('leaves out the arguments only a chat app can fill', () => {
    for (const tool of ['start_video', 'estimate_video_cost', 'start_image']) {
      const schema = doc.paths[`/api/v1/tools/${tool}`].post.requestBody.content['application/json'].schema
      for (const argument of ['photo', 'photoToken', 'referenceChoice']) expect(schema.properties[argument], `${tool} ${argument}`).toBeUndefined()
      expect(schema.properties.prompt, tool).toBeDefined()
      expect(schema.required).toEqual(['prompt'])
    }
  })

  it('lists the brand tools only while brands are open to customers', () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    expect(Object.keys((buildOpenApi(ORIGIN) as Doc).paths)).not.toContain('/api/v1/tools/add_brand')
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    const paths = Object.keys((buildOpenApi(ORIGIN) as Doc).paths)
    for (const name of BRAND_API_TOOL_NAMES) expect(paths).toContain(`/api/v1/tools/${name}`)
  })

  it('never lists a chat-only or staff-only tool', () => {
    const paths = Object.keys(doc.paths)
    for (const name of ['pick_reference', 'show_media_gallery', 'save_chat_photo', 'post_it', 'search_ad_library', 'watch_video']) {
      expect(paths).not.toContain(`/api/v1/tools/${name}`)
    }
  })
})

describe('/openapi.json and /api/openapi.yaml', () => {
  const request = (path: string) => new Request(`https://stg.a47media.com${path}`, { headers: { host: 'stg.a47media.com' } })

  it('serve the same document for the host they are asked on', async () => {
    const json = getJson(request('/openapi.json'))
    const yaml = getYaml(request('/api/openapi.yaml'))
    expect(json.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(yaml.headers.get('content-type')).toBe('application/yaml; charset=utf-8')
    const fromJson = JSON.parse(await json.text())
    // JSON is YAML 1.2, so the YAML body parses as JSON too.
    expect(JSON.parse(await yaml.text())).toEqual(fromJson)
    expect(fromJson.servers[0].url).toBe('https://stg.a47media.com')
  })
})
