import { redirect } from 'next/navigation'

export default function AiVoicePage() {
  redirect('/dashboard/ai-audio?mode=voiceover')
}
