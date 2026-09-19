import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migrationPath = resolve(process.cwd(), 'supabase/migrations/20260915_03_audio_scene_generations.sql')

describe('Sound Scene migration contract', () => {
  it('provides private owner-scoped persistence and generation-specific atomic billing', () => {
    const sql = readFileSync(migrationPath, 'utf8').toLowerCase()

    expect(sql).toContain('create table public.audio_scene_assets')
    expect(sql).toContain('create table public.audio_scene_generations')
    expect(sql).toContain('audio_scene_assets_owner_created_idx')
    expect(sql).toContain('audio_scene_generations_owner_created_idx')
    expect(sql).toMatch(/kind in \('image', 'video', 'audio_scene'\)/)
    expect(sql).toContain('audio_scene_media_request_owner_fk')
    expect(sql).toContain('references public.media_generation_requests(id, publisher_id)')
    expect(sql).toContain('greatest(1, ceil(p_requested_duration_sec / 30.0))')
    expect(sql).toContain('idempotency conflict')
    expect(sql).toContain('for update')
    expect(sql).not.toContain('refund_voice_credits')

    for (const name of [
      'create_audio_scene_generation', 'refund_audio_scene_credits',
      'bind_audio_scene_workflow_run', 'claim_audio_scene_generation',
      'complete_audio_scene_generation', 'fail_audio_scene_generation',
      'mark_audio_scene_indeterminate', 'resolve_indeterminate_audio_scene',
    ]) {
      expect(sql).toContain(`create or replace function public.${name}`)
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^;]+from public, anon, authenticated;`))
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^;]+to service_role;`))
    }

    for (const table of ['audio_scene_assets', 'audio_scene_generations']) {
      expect(sql).toContain(`alter table public.${table} enable row level security`)
      expect(sql).toMatch(new RegExp(`on public\\.${table} for select to authenticated\\s+using \\(publisher_id = \\(select auth\\.uid\\(\\)\\)\\)`))
      expect(sql).not.toContain(`grant select on public.${table} to authenticated`)
      const grant = sql.match(new RegExp(`grant select \\(([^;]+)\\)\\s+on public\\.${table} to authenticated`))
      expect(grant).not.toBeNull()
      expect(grant?.[1]).not.toMatch(/storage_path|output_path|provider_request_id|reference_manifest|reconciliation_evidence/)
    }
    expect(sql).toContain("retry-confirmed-not-accepted")
    expect(sql).toContain("refund-confirmed-nondelivery")
  })

  it('keeps the audio-scenes bucket private with bounded verified formats', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/infrastructure/20260915_ensure_audio_scenes_bucket.sql'), 'utf8').toLowerCase()
    expect(sql).toContain("'audio-scenes'")
    expect(sql).toContain('false')
    expect(sql).toContain('26214400')
    expect(sql).toContain('on conflict (id) do update')
    expect(sql).not.toContain('create policy')
    for (const mime of ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/opus', 'audio/l16', 'image/jpeg', 'image/png', 'image/webp']) {
      expect(sql).toContain(`'${mime}'`)
    }
  })
})
