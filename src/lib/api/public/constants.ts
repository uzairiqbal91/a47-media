// ENG-2304: A47 Media API constants shared by the API, its OpenAPI document and the /developers copy.
// No imports, so the copy modules can use them without an import cycle.

/** Andre, 23 Nov: 60 API calls a minute per key. */
export const API_RATE_LIMIT = { windowSeconds: 60, max: 60 } as const

/** Every tool endpoint is POST {API_TOOL_PATH_PREFIX}/{tool name}. */
export const API_TOOL_PATH_PREFIX = '/api/v1/tools'

export const OPENAPI_JSON_PATH = '/openapi.json'
export const OPENAPI_YAML_PATH = '/api/openapi.yaml'
