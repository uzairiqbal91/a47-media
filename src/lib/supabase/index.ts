// Supabase client barrel exports
// Renamed exports to clarify usage context (both client.ts and server.ts export createClient())

// Browser client (for client components)
export { createClient as createBrowserClient } from './client'

// Server clients (for server components and API routes)
export { createClient as createServerClient, createServiceClient } from './server'
