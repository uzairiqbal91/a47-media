/** Dependency that blocks a lens archive operation */
export interface ArchiveDependency {
  type: string
  id?: string
  name?: string
  link: string
}

/** Response from POST /api/lens/[id]/archive */
export interface ArchiveResponse {
  blocked?: boolean
  error_code?: string
  dependencies?: ArchiveDependency[]
  archived?: boolean
  lens_id?: string
  error?: string
}
