#!/usr/bin/env node
/**
 * One-time script: Insert Voice Design voices into tts_voices table
 * and update presenters.default_voice to use them.
 *
 * Voice Design voices use the DashScope voice ID as the `name` column
 * (same pattern as stock voices where "Neil" is both the display name
 * and the DashScope voice ID). The `description` field holds the
 * human-friendly label shown in the UI dropdown.
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://cfsktcwxalknmohpuocg.supabase.co';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
  || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!SUPABASE_SERVICE_KEY) {
  console.error('Set SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

const ALI_VOICE_ID = 'qwen-tts-vd-a47_ali-voice-20260226160128281-c619';
const AISHA_VOICE_ID = 'qwen-tts-vd-a47_aisha-voice-20260226160154426-8d10';

async function main() {
  // 1. Check existing tts_voices
  const { data: existing, error: listErr } = await supabase
    .from('tts_voices')
    .select('id, name, gender, description');

  if (listErr) {
    console.error('Failed to list tts_voices:', listErr.message);
    process.exit(1);
  }

  console.log('Current tts_voices:');
  for (const v of existing) {
    console.log(`  ${v.name} (${v.gender}) — ${v.description || '(no desc)'}`);
  }

  // 2. Insert Voice Design voices (auto-generate UUID for id)
  const voicesToInsert = [
    {
      name: ALI_VOICE_ID,
      gender: 'male',
      description: 'A47 Ali — Custom designed voice, direct and authoritative',
      sample_url: null,
      is_active: true,
    },
    {
      name: AISHA_VOICE_ID,
      gender: 'female',
      description: 'A47 Aisha — Custom designed voice, composed and insightful',
      sample_url: null,
      is_active: true,
    },
  ];

  const { data: inserted, error: insertErr } = await supabase
    .from('tts_voices')
    .insert(voicesToInsert)
    .select();

  if (insertErr) {
    console.error('Failed to insert voices:', insertErr.message);
    // Check if it's a unique constraint error (already exists)
    if (insertErr.message.includes('duplicate')) {
      console.log('Voices may already exist. Checking...');
      const { data: check } = await supabase
        .from('tts_voices')
        .select('id, name')
        .in('name', [ALI_VOICE_ID, AISHA_VOICE_ID]);
      console.log('Existing Voice Design entries:', check);
    }
    if (!insertErr.message.includes('duplicate')) process.exit(1);
  } else {
    console.log('\nInserted voices:');
    for (const v of inserted) {
      console.log(`  ✓ ${v.name} (id: ${v.id})`);
    }
  }

  // 3. Update presenters.default_voice to use Voice Design voice IDs
  // Note: default_voice stores the `name` from tts_voices (the DashScope voice ID)
  const { data: aliPresenters, error: aliErr } = await supabase
    .from('presenters')
    .update({ default_voice: ALI_VOICE_ID })
    .eq('name', 'Ali')
    .select('id, name, default_voice');

  if (aliErr) {
    console.error('Failed to update Ali default_voice:', aliErr.message);
  } else {
    console.log('\nUpdated Ali presenter:');
    for (const p of aliPresenters) {
      console.log(`  ✓ ${p.name} → default_voice = ${p.default_voice}`);
    }
  }

  const { data: aishaPresenters, error: aishaErr } = await supabase
    .from('presenters')
    .update({ default_voice: AISHA_VOICE_ID })
    .eq('name', 'Aisha')
    .select('id, name, default_voice');

  if (aishaErr) {
    console.error('Failed to update Aisha default_voice:', aishaErr.message);
  } else {
    console.log('\nUpdated Aisha presenter:');
    for (const p of aishaPresenters) {
      console.log(`  ✓ ${p.name} → default_voice = ${p.default_voice}`);
    }
  }

  // 4. Verify final state
  const { data: finalVoices } = await supabase
    .from('tts_voices')
    .select('id, name, gender, is_active, description')
    .order('name');

  console.log('\nFinal tts_voices table:');
  for (const v of finalVoices) {
    const tag = v.name.startsWith('qwen-tts-vd-') ? '★ DESIGN' : '  stock';
    console.log(`  ${v.is_active ? '✓' : '✗'} [${tag}] ${v.description || v.name} (${v.gender})`);
  }

  const { data: presentersState } = await supabase
    .from('presenters')
    .select('name, default_voice, gender');

  console.log('\nPresenters default_voice:');
  for (const p of presentersState) {
    console.log(`  ${p.name} (${p.gender}) → ${p.default_voice}`);
  }
}

main().catch(console.error);
