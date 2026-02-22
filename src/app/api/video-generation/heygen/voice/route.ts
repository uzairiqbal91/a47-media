import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

type Gender = 'male' | 'female'

interface VoiceEntry {
  voice_id: string
  language: string
  gender: Gender
  name: string
  preview_audio: string
}

interface VoiceGroup {
  male: VoiceEntry[]
  female: VoiceEntry[]
}

const voices: Record<string, VoiceGroup> = {
  urdu: {
    male: [
      {
        voice_id: '340db80b009349c3a0aa1ab21abb3a14',
        language: 'Urdu',
        gender: 'male',
        name: 'Asad - Natural',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/qbUiGnDHZsZRhcQNERRLGG.wav',
      },
      {
        voice_id: '7001a39135544c608cd53e6b575faa5c',
        language: 'Urdu',
        gender: 'male',
        name: 'Salman - Natural',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/qtmpsYPpqDDryANT9q2vxZ.wav',
      },
    ],
    female: [
      {
        voice_id: '1ef3312fdf2347f8a7f3e9bcbf26144f',
        language: 'Urdu',
        gender: 'female',
        name: 'Gul - Natural',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/kUMWFP7i8gvVkCSUKJ8Nt8.wav',
      },
      {
        voice_id: 'df1b0eaaf0cb4229b238ec530828ea83',
        language: 'Urdu',
        gender: 'female',
        name: 'Uzma - Natural',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/myqPkFjsztfyCdTNanH3LT.wav',
      },
    ],
  },
  english: {
    male: [
      {
        voice_id: 'ec4aa6ac882147ffb679176d49f3e41f',
        language: 'English',
        gender: 'male',
        name: 'Eric - Newscaster',
        preview_audio: 'https://static.heygen.ai/voice_preview/QyfEredcYX3MKGkBGudZ9H.wav',
      },
      {
        voice_id: '06c816b952f14fa9b3a6c42aa151f731',
        language: 'English',
        gender: 'male',
        name: 'William Prescott - Broadcaster',
        preview_audio: 'https://resource2.heygen.ai/text_to_speech/855c71ccf90e4141871bedb467c0ea01/06c816b952f14fa9b3a6c42aa151f731/id=e2068df2-42c6-4859-a535-a2d4b99bab42.wav',
      },
    ],
    female: [
      {
        voice_id: '66a21dedf2c842b8a516cdb264360e0e',
        language: 'English',
        gender: 'female',
        name: 'Neerja - Newscaster',
        preview_audio: 'https://static.heygen.ai/voice_preview/RcDW6eTi2rGrVyFJZYdr2G.wav',
      },
      {
        voice_id: '5f745b3db0db43739f31499f4f0aedd6',
        language: 'English',
        gender: 'female',
        name: 'Claire Lawson - Broadcaster',
        preview_audio: '',
      },
    ],
  },
  arabic: {
    male: [
      {
        voice_id: '11815f082eea4e4ba3b3952ad05c0097',
        language: 'Arabic',
        gender: 'male',
        name: 'Jamal - Newscaster',
        preview_audio: 'https://static.heygen.ai/voice_preview/a20f914b0d6c448b81df16589f82fe2d.wav',
      },
      {
        voice_id: 'a72281fc65c542559bbc63d9ec5c866f',
        language: 'Arabic',
        gender: 'male',
        name: 'Ali - Newscaster',
        preview_audio: 'https://static.heygen.ai/voice_preview/db8aa10aeb34419a97bf2dd6c5076a4b.wav',
      },
    ],
    female: [
      {
        voice_id: 'f578e0a57c0b4b46a510bcfdca45a26c',
        language: 'Arabic',
        gender: 'female',
        name: 'Amina - Newscaster',
        preview_audio: 'https://static.heygen.ai/voice_preview/936fae57e54d47e58ee1ca0d6efd6e0b.wav',
      },
      {
        voice_id: '611235e8461c4071b308cbb697a44e5c',
        language: 'Arabic',
        gender: 'female',
        name: 'Mouna - Newscaster',
        preview_audio: 'https://static.heygen.ai/voice_preview/a0ae4f7d37404d3daa14905975499225.wav',
      },
    ],
  },
  multilingual: {
    male: [
      {
        voice_id: '9ff7fd2dd9114c3bae005e62aa485e52',
        language: 'Multilingual',
        gender: 'male',
        name: 'Daran outside sitting',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/7E62giDuJiAWSdmBeNcvin.mp3',
      },
      {
        voice_id: '0ac81e725f4948dfa9638ceca216bcfa',
        language: 'Multilingual',
        gender: 'male',
        name: 'Daran outside walking',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/KbaxAZ77k3t5dWNBhj9NnD.mp3',
      },
    ],
    female: [
      {
        voice_id: 'bd0b9af178ed4327a5b43666c4e975b4',
        language: 'Multilingual',
        gender: 'female',
        name: 'Gail outside walking',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/DwKWUaydnKowuaQPG6YfR3.mp3',
      },
      {
        voice_id: 'c4be407b9d94405a9eb403190d77c851',
        language: 'Multilingual',
        gender: 'female',
        name: 'Lea outside walking',
        preview_audio: 'https://resource.heygen.ai/text_to_speech/UeAQq9G7Emt3MirTwPkXR3.mp3',
      },
    ],
  },
};

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()

  const language = (body.language || '').toLowerCase()
  const gender = (body.gender || '').toLowerCase() as Gender

  let result: VoiceEntry[]

  if (voices[language]?.[gender]) {
    result = voices[language][gender]
  } else if (voices['multilingual']?.[gender]) {
    result = voices['multilingual'][gender]
  } else {
    result = []
  }

  return NextResponse.json(result)
}