import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { SignJWT, jwtVerify, type JWTPayload } from 'jose'
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CONSENT_TTL_SECONDS,
  JWT_TYP,
} from '@/lib/mcp/oauth/constants'

function signingSecretBytes(): Uint8Array {
  const explicit = process.env.MCP_OAUTH_SIGNING_SECRET
  const source = explicit && explicit.length >= 32
    ? explicit
    : process.env.SUPABASE_SERVICE_ROLE_KEY
      ? `mcp-oauth:${process.env.SUPABASE_SERVICE_ROLE_KEY}`
      : null
  if (!source) throw new Error('MCP_OAUTH_SIGNING_SECRET is not set')
  return new Uint8Array(createHash('sha256').update(source).digest())
}

function hmacKey(): Buffer {
  return Buffer.from(signingSecretBytes())
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url')
}

export function pkceS256(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url')
}

export function timingSafeEqualString(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export type ConsentPayload = {
  clientId: string
  clientName: string
  redirectUri: string
  codeChallenge: string
  state: string | null
  resource: string
  scopes: string[]
  exp: number
}

export function signConsent(payload: Omit<ConsentPayload, 'exp'>): string {
  const body: ConsentPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + CONSENT_TTL_SECONDS,
  }
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url')
  const mac = createHmac('sha256', hmacKey()).update(encoded).digest('base64url')
  return `${encoded}.${mac}`
}

export function readConsent(value: string | null): ConsentPayload | null {
  if (!value) return null
  const dot = value.indexOf('.')
  if (dot <= 0) return null
  const encoded = value.slice(0, dot)
  const mac = value.slice(dot + 1)
  const expected = createHmac('sha256', hmacKey()).update(encoded).digest('base64url')
  if (!timingSafeEqualString(mac, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ConsentPayload
    if (typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) return null
    if (typeof payload.clientId !== 'string' || typeof payload.redirectUri !== 'string') return null
    if (typeof payload.codeChallenge !== 'string' || typeof payload.resource !== 'string') return null
    if (!Array.isArray(payload.scopes)) return null
    return payload
  } catch {
    return null
  }
}

export type AccessTokenClaims = {
  publisherId: string
  clientId: string
  scopes: string[]
  expiresAt: number
}

type AccessJwtPayload = JWTPayload & {
  client_id?: unknown
  scope?: unknown
}

export async function signAccessToken(input: {
  publisherId: string
  clientId: string
  scopes: string[]
  issuer: string
  audience: string
}): Promise<{ token: string; expiresIn: number }> {
  const token = await new SignJWT({
    client_id: input.clientId,
    scope: input.scopes.join(' '),
  })
    .setProtectedHeader({ alg: 'HS256', typ: JWT_TYP })
    .setIssuer(input.issuer)
    .setAudience(input.audience)
    .setSubject(input.publisherId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .setJti(randomToken())
    .sign(signingSecretBytes())
  return { token, expiresIn: ACCESS_TOKEN_TTL_SECONDS }
}

export async function verifyAccessToken(
  token: string,
  input: { issuer: string; audience: string },
): Promise<AccessTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, signingSecretBytes(), {
      issuer: input.issuer,
      audience: input.audience,
      algorithms: ['HS256'],
    })
    const typed = payload as AccessJwtPayload
    if (typeof typed.sub !== 'string' || typeof typed.client_id !== 'string') return null
    if (typeof typed.scope !== 'string' || typeof typed.exp !== 'number') return null
    const scopes = typed.scope.split(' ').filter(Boolean)
    return {
      publisherId: typed.sub,
      clientId: typed.client_id,
      scopes,
      expiresAt: typed.exp,
    }
  } catch {
    return null
  }
}
