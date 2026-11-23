// ENG-2304: the OpenAPI 3.1 description of the A47 Media API, served at /openapi.json and /api/openapi.yaml.
// One POST operation per API tool. Its operationId is the tool name, so the operations can be passed
// straight to LLM function calling. The request body is the MCP tool's own input schema (tool-schemas.json,
// kept in step by its test), and the description is the line Settings and /developers show.
import { MCP_OAUTH_AUTHORIZE_PATH, MCP_OAUTH_REGISTER_PATH, MCP_OAUTH_SCOPES, MCP_OAUTH_TOKEN_PATH } from '@/lib/mcp/oauth/constants'
import { API_DOCS_PATH } from './errors'
import { API_RATE_LIMIT, API_TOOL_PATH_PREFIX } from './constants'
import { CHAT_ONLY_ARGUMENTS, apiToolGroup, apiToolLine, apiToolNames, toolSpends } from './tools'
import TOOL_SCHEMAS from './tool-schemas.json'

type JsonSchema = Record<string, unknown>
const SCHEMAS = TOOL_SCHEMAS as Record<string, { title: string | null; inputSchema: JsonSchema }>

export const OPENAPI_VERSION = '3.1.0'

export { toolSpends } from './tools'

/** The MCP input schema without its $schema line and without the arguments only a chat app can fill. */
function requestSchema(name: string): JsonSchema {
  const { $schema: _dialect, ...schema } = SCHEMAS[name]?.inputSchema ?? { type: 'object', properties: {} }
  const properties = { ...((schema.properties as Record<string, unknown> | undefined) ?? {}) }
  for (const argument of CHAT_ONLY_ARGUMENTS) delete properties[argument]
  const required = Array.isArray(schema.required)
    ? (schema.required as string[]).filter((field) => !(CHAT_ONLY_ARGUMENTS as readonly string[]).includes(field))
    : undefined
  return { ...schema, properties, ...(required ? { required } : {}) }
}

function errorResponse(description: string, headers?: Record<string, unknown>) {
  return {
    description,
    ...(headers ? { headers } : {}),
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  }
}

export function buildOpenApi(origin: string): Record<string, unknown> {
  const o = origin.replace(/\/$/, '')
  const names = apiToolNames()
  const paths: Record<string, unknown> = {}
  for (const name of names) {
    const spends = toolSpends(name)
    const line = apiToolLine(name)
    paths[`${API_TOOL_PATH_PREFIX}/${name}`] = {
      post: {
        operationId: name,
        summary: SCHEMAS[name]?.title ?? name,
        description: `${line}${spends ? ' Can use the account’s usage, so it needs the media:write scope.' : ''}`,
        tags: [apiToolGroup(name)],
        security: [{ apiKey: [] }, { oauth2: spends ? ['media:read', 'media:write'] : ['media:read'] }],
        requestBody: {
          required: true,
          description: `The ${name} arguments. Send {} when there are none.`,
          content: { 'application/json': { schema: requestSchema(name) } },
        },
        responses: {
          '200': {
            description: `What ${name} answered.`,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ToolResult' } } },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '422': { $ref: '#/components/responses/ToolError' },
          '429': { $ref: '#/components/responses/RateLimited' },
          '502': { $ref: '#/components/responses/ServerError' },
        },
      },
    }
  }

  return {
    openapi: OPENAPI_VERSION,
    info: {
      title: 'A47 Media API',
      version: '1.0.0',
      summary: 'Make on-brand AI video, images, voiceovers, sound and video ads from code.',
      description:
        'The A47 Media API runs the same tools as the A47 MCP server, one POST endpoint per tool, with the same keys, quotes and charges. ' +
        'Every file uses the account’s weekly usage, counted in US dollars. Tools that quote first (videos, ads, checks) answer with a price; call them again with confirmedUsageCents to start. ' +
        'Pass the same idempotencyKey when retrying a start, so a retry never charges twice. ' +
        `Each key can make ${API_RATE_LIMIT.max} calls a minute. Errors are JSON: { "error": { "code", "message", "hint", "docs" } }.`,
      termsOfService: `${o}/terms-of-service`,
      contact: { name: 'A47 Media', url: `${o}/contact` },
    },
    externalDocs: { description: 'A47 Media API and MCP for Developers', url: `${o}${API_DOCS_PATH}` },
    servers: [{ url: o, description: 'A47 Media' }],
    security: [{ apiKey: [] }, { oauth2: ['media:read'] }],
    tags: [...new Set(names.map(apiToolGroup))].map((tag) => ({ name: tag })),
    paths,
    components: {
      securitySchemes: {
        apiKey: {
          type: 'http',
          scheme: 'bearer',
          description: 'A personal a47_live_ key from Settings → API & MCP, sent as Authorization: Bearer <key>. It can read and spend.',
        },
        oauth2: {
          type: 'oauth2',
          description: `Sign in on A47 (used by Claude.ai and ChatGPT). Clients register at ${MCP_OAUTH_REGISTER_PATH}.`,
          flows: {
            authorizationCode: {
              authorizationUrl: `${o}${MCP_OAUTH_AUTHORIZE_PATH}`,
              tokenUrl: `${o}${MCP_OAUTH_TOKEN_PATH}`,
              scopes: Object.fromEntries(
                MCP_OAUTH_SCOPES.map((scope) => [scope, scope === 'media:write' ? 'Create media (uses usage)' : 'View media and account details']),
              ),
            },
          },
        },
      },
      schemas: {
        ToolResult: {
          type: 'object',
          required: ['tool', 'text', 'content'],
          properties: {
            tool: { type: 'string', description: 'The tool that answered.' },
            text: { type: 'string', description: 'The answer as plain text: links, ids, prices and next steps.' },
            content: {
              type: 'array',
              description: 'The MCP content blocks: text, and image or audio previews where the tool returns them.',
              items: { $ref: '#/components/schemas/ContentBlock' },
            },
            structuredContent: { type: 'object', additionalProperties: true, description: 'Machine-readable fields, when the tool returns them.' },
          },
        },
        ContentBlock: {
          type: 'object',
          required: ['type'],
          properties: {
            type: { type: 'string', enum: ['text', 'image', 'audio', 'resource', 'resource_link'] },
            text: { type: 'string' },
            mimeType: { type: 'string' },
            data: { type: 'string', description: 'Base64 data for an image or audio preview.' },
            uri: { type: 'string' },
          },
          additionalProperties: true,
        },
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message', 'hint', 'docs'],
              properties: {
                code: {
                  type: 'string',
                  enum: [
                    'not_found', 'method_not_allowed', 'unauthorized', 'invalid_token', 'insufficient_scope', 'tool_not_allowed',
                    'unknown_tool', 'invalid_body', 'invalid_arguments', 'tool_error', 'rate_limited', 'server_error',
                  ],
                  description: 'Stable, machine-readable error code.',
                },
                message: { type: 'string', description: 'What went wrong.' },
                hint: { type: 'string', description: 'What to do next.' },
                docs: { type: 'string', format: 'uri' },
              },
            },
            tool: { type: 'string' },
            text: { type: 'string' },
            content: { type: 'array', items: { $ref: '#/components/schemas/ContentBlock' } },
          },
        },
      },
      responses: {
        BadRequest: errorResponse('The body is not a JSON object, or the arguments do not match the schema (invalid_body, invalid_arguments).'),
        Unauthorized: errorResponse('No key, or the key was not accepted (unauthorized, invalid_token).'),
        Forbidden: errorResponse('The token cannot spend usage, or the tool is not open to this account (insufficient_scope, tool_not_allowed).'),
        ToolError: errorResponse('The tool ran and refused or failed, for example not enough usage left (tool_error). The message says what to change.'),
        RateLimited: errorResponse(`More than ${API_RATE_LIMIT.max} calls in a minute with this key (rate_limited).`, {
          'Retry-After': { description: 'Seconds to wait.', schema: { type: 'integer' } },
        }),
        ServerError: errorResponse('The tool could not be run (server_error). Try again in a minute.'),
      },
    },
  }
}
