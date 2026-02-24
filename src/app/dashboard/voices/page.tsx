import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { QWEN_TTS_VOICES } from '@/lib/ai/dashscope-tts'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'

interface VoiceSampleCatalogRow {
  voice_id: string
  voice_label: string
  slug: string
  description: string
  gender: string
  public_url: string
  provider: string
  model: string
  sample_text: string
  generated_at: string
}

export default async function VoiceCatalogPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const { data, error } = await supabase
    .from('voice_samples')
    .select('voice_id, voice_label, slug, description, gender, public_url, provider, model, sample_text, generated_at')
    .order('voice_label', { ascending: true })

  const dbRows = !error ? ((data || []) as VoiceSampleCatalogRow[]) : []

  const fallbackRows: VoiceSampleCatalogRow[] = QWEN_TTS_VOICES.map(voice => ({
    voice_id: voice.id,
    voice_label: voice.label,
    slug: voice.id.toLowerCase().replace(/\s+/g, '-'),
    description: voice.description,
    gender: voice.gender,
    public_url: voice.preview_url,
    provider: 'dashscope',
    model: 'qwen3-tts-instruct-flash',
    sample_text: 'Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.',
    generated_at: '',
  }))

  const rows = dbRows.length > 0 ? dbRows : fallbackRows

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
          Voice Catalog
        </h1>
        <p className="text-muted-foreground font-['Montserrat',sans-serif]">
          Browse and preview all stock voice samples used for audio generation.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {rows.map(voice => (
          <Card key={voice.voice_id} className="border border-border bg-card">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-foreground">{voice.voice_label}</h2>
                  <p className="text-xs text-muted-foreground">{voice.description}</p>
                </div>
                <Badge variant="secondary" className="capitalize">{voice.gender}</Badge>
              </div>

              <audio controls preload="none" className="w-full">
                <source src={voice.public_url} type="audio/wav" />
                Your browser does not support audio playback.
              </audio>

              <div className="text-xs text-muted-foreground space-y-1">
                <p><span className="font-medium text-foreground">Voice ID:</span> {voice.voice_id}</p>
                <p><span className="font-medium text-foreground">Model:</span> {voice.model}</p>
                <p><span className="font-medium text-foreground">Provider:</span> {voice.provider}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="border-dashed">
        <CardContent className="p-4 text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          <p>
            Sample prompt:
          </p>
          <p className="mt-1 text-foreground">{rows[0]?.sample_text || 'No sample text available.'}</p>
        </CardContent>
      </Card>
    </div>
  )
}
