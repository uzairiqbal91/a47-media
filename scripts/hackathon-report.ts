/**
 * Hackathon Stats Report — March 28, 2026 (KL Time, UTC+8)
 * Queries Supabase for all AI video & image generation activity during the hackathon.
 *
 * Usage: npx tsx scripts/hackathon-report.ts
 */

import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
import { resolve } from 'path';

dotenv.config({ path: resolve(__dirname, '../.env.local') });

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// March 28 KL time (UTC+8) = March 27 16:00 UTC to March 28 16:00 UTC
// Widen window to catch spillover
const START = '2026-03-27T16:00:00Z'; // Mar 28 00:00 KL
const END = '2026-03-29T16:00:00Z';   // Mar 30 00:00 KL (generous)

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function fmt(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${(seconds / 60).toFixed(1)}min`;
}

async function fetchAll(table: string, select: string, filters: (q: any) => any) {
  const rows: any[] = [];
  let from = 0;
  const PAGE = 1000;
  while (true) {
    let q = supabase.from(table).select(select).gte('created_at', START).lte('created_at', END).range(from, from + PAGE - 1);
    q = filters(q);
    const { data, error } = await q;
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return rows;
}

async function main() {
  console.log('='.repeat(70));
  console.log('  A47 x BytePlus Hackathon Report');
  console.log(`  Date: March 28, 2026 (KL Time)`);
  console.log(`  Query window: ${START} → ${END}`);
  console.log('='.repeat(70));

  // ── Videos ──
  console.log('\n📹 AI VIDEO GENERATIONS');
  console.log('-'.repeat(50));

  const videos = await fetchAll('ai_video_generations', '*', (q: any) => q);
  console.log(`Total videos submitted: ${videos.length}`);

  const byStatus: Record<string, number> = {};
  const byModel: Record<string, number> = {};
  const byCompletionMethod: Record<string, number> = {};
  const byAccountIndex: Record<string, number> = {};
  const uniqueUsers = new Set<string>();
  const genTimes: number[] = [];
  const queueTimes: number[] = [];
  const totalTimes: number[] = [];

  for (const v of videos) {
    byStatus[v.status] = (byStatus[v.status] || 0) + 1;
    byModel[v.model || 'unknown'] = (byModel[v.model || 'unknown'] || 0) + 1;
    if (v.completed_via) byCompletionMethod[v.completed_via] = (byCompletionMethod[v.completed_via] || 0) + 1;
    if (v.account_index != null) {
      const key = `account_${v.account_index}`;
      byAccountIndex[key] = (byAccountIndex[key] || 0) + 1;
    }
    if (v.publisher_id) uniqueUsers.add(v.publisher_id);

    if (v.completed_at && v.created_at) {
      totalTimes.push((new Date(v.completed_at).getTime() - new Date(v.created_at).getTime()) / 1000);
    }
    if (v.processing_started_at && v.created_at) {
      queueTimes.push((new Date(v.processing_started_at).getTime() - new Date(v.created_at).getTime()) / 1000);
    }
    if (v.completed_at && v.processing_started_at) {
      genTimes.push((new Date(v.completed_at).getTime() - new Date(v.processing_started_at).getTime()) / 1000);
    }
  }

  console.log(`Unique users: ${uniqueUsers.size}`);
  console.log(`\nBy status:`);
  for (const [status, count] of Object.entries(byStatus).sort((a, b) => b[1] - a[1])) {
    const pct = ((count / videos.length) * 100).toFixed(1);
    console.log(`  ${status}: ${count} (${pct}%)`);
  }

  console.log(`\nBy model:`);
  for (const [model, count] of Object.entries(byModel).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${model}: ${count}`);
  }

  if (Object.keys(byCompletionMethod).length > 0) {
    const completedTotal = Object.values(byCompletionMethod).reduce((a, b) => a + b, 0);
    console.log(`\nCompletion method:`);
    for (const [method, count] of Object.entries(byCompletionMethod).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${method}: ${count} (${((count / completedTotal) * 100).toFixed(1)}%)`);
    }
  }

  if (Object.keys(byAccountIndex).length > 0) {
    console.log(`\nByteplus account distribution:`);
    for (const [acc, count] of Object.entries(byAccountIndex).sort()) {
      console.log(`  ${acc}: ${count}`);
    }
  }

  if (totalTimes.length > 0) {
    console.log(`\n⏱️  Timing (completed videos: ${totalTimes.length})`);
    console.log(`  Total (submit → complete):`);
    console.log(`    Avg: ${fmt(totalTimes.reduce((a, b) => a + b, 0) / totalTimes.length)}`);
    console.log(`    P50: ${fmt(percentile(totalTimes, 50))}`);
    console.log(`    P95: ${fmt(percentile(totalTimes, 95))}`);
    console.log(`    Min: ${fmt(Math.min(...totalTimes))}`);
    console.log(`    Max: ${fmt(Math.max(...totalTimes))}`);
  }

  if (queueTimes.length > 0) {
    console.log(`  Queue wait (submit → processing):`);
    console.log(`    Avg: ${fmt(queueTimes.reduce((a, b) => a + b, 0) / queueTimes.length)}`);
    console.log(`    P50: ${fmt(percentile(queueTimes, 50))}`);
    console.log(`    P95: ${fmt(percentile(queueTimes, 95))}`);
  }

  if (genTimes.length > 0) {
    console.log(`  Generation (processing → complete):`);
    console.log(`    Avg: ${fmt(genTimes.reduce((a, b) => a + b, 0) / genTimes.length)}`);
    console.log(`    P50: ${fmt(percentile(genTimes, 50))}`);
    console.log(`    P95: ${fmt(percentile(genTimes, 95))}`);
  }

  // Reupload stats
  const reuploadStatuses: Record<string, number> = {};
  for (const v of videos) {
    if (v.reupload_status) {
      reuploadStatuses[v.reupload_status] = (reuploadStatuses[v.reupload_status] || 0) + 1;
    }
  }
  if (Object.keys(reuploadStatuses).length > 0) {
    console.log(`\nReupload to Supabase:`);
    for (const [s, c] of Object.entries(reuploadStatuses)) {
      console.log(`  ${s}: ${c}`);
    }
  }

  // Hourly breakdown
  const hourly: Record<string, number> = {};
  for (const v of videos) {
    const d = new Date(v.created_at);
    // Convert to KL time (UTC+8)
    const klHour = new Date(d.getTime() + 8 * 60 * 60 * 1000);
    const key = klHour.toISOString().slice(0, 13).replace('T', ' ') + ':00 KL';
    hourly[key] = (hourly[key] || 0) + 1;
  }
  if (Object.keys(hourly).length > 0) {
    console.log(`\n📊 Hourly submission volume (KL time):`);
    for (const [hour, count] of Object.entries(hourly).sort()) {
      const bar = '█'.repeat(Math.ceil(count / 5));
      console.log(`  ${hour}: ${count.toString().padStart(4)} ${bar}`);
    }
  }

  // ── Images ──
  console.log('\n\n🖼️  AI IMAGE GENERATIONS');
  console.log('-'.repeat(50));

  const images = await fetchAll('ai_image_generations', '*', (q: any) => q);
  console.log(`Total images generated: ${images.length}`);

  if (images.length > 0) {
    const imgByStatus: Record<string, number> = {};
    const imgUsers = new Set<string>();
    for (const img of images) {
      imgByStatus[img.status] = (imgByStatus[img.status] || 0) + 1;
      if (img.publisher_id) imgUsers.add(img.publisher_id);
    }
    console.log(`Unique users: ${imgUsers.size}`);
    console.log(`By status:`);
    for (const [s, c] of Object.entries(imgByStatus).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${s}: ${c}`);
    }
  }

  // ── Credits ──
  console.log('\n\n💰 CREDIT TRANSACTIONS');
  console.log('-'.repeat(50));

  const txns = await fetchAll('credit_transactions', '*', (q: any) => q);
  console.log(`Total transactions: ${txns.length}`);

  if (txns.length > 0) {
    const byType: Record<string, { count: number; total: number }> = {};
    for (const t of txns) {
      if (!byType[t.type]) byType[t.type] = { count: 0, total: 0 };
      byType[t.type].count++;
      byType[t.type].total += Math.abs(t.amount);
    }
    for (const [type, data] of Object.entries(byType)) {
      console.log(`  ${type}: ${data.count} transactions, ${data.total} credits total`);
    }

    // By description
    const byDesc: Record<string, number> = {};
    for (const t of txns) {
      byDesc[t.description || 'unknown'] = (byDesc[t.description || 'unknown'] || 0) + 1;
    }
    console.log(`\nBy description:`);
    for (const [d, c] of Object.entries(byDesc).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${d}: ${c}`);
    }
  }

  // ── Summary ──
  const completed = byStatus['completed'] || 0;
  const failed = byStatus['failed'] || 0;
  const successRate = videos.length > 0 ? ((completed / (completed + failed)) * 100).toFixed(1) : 'N/A';

  console.log('\n\n' + '='.repeat(70));
  console.log('  EXECUTIVE SUMMARY');
  console.log('='.repeat(70));
  console.log(`  Total videos submitted:     ${videos.length}`);
  console.log(`  Videos completed:           ${completed}`);
  console.log(`  Videos failed:              ${failed}`);
  console.log(`  Success rate:               ${successRate}%`);
  console.log(`  Total images generated:     ${images.length}`);
  console.log(`  Unique video users:         ${uniqueUsers.size}`);
  console.log(`  Credit transactions:        ${txns.length}`);
  if (totalTimes.length > 0) {
    console.log(`  Avg generation time:        ${fmt(totalTimes.reduce((a, b) => a + b, 0) / totalTimes.length)}`);
    console.log(`  P95 generation time:        ${fmt(percentile(totalTimes, 95))}`);
  }
  if (Object.keys(byCompletionMethod).length > 0) {
    const webhookPct = byCompletionMethod['webhook']
      ? ((byCompletionMethod['webhook'] / Object.values(byCompletionMethod).reduce((a, b) => a + b, 0)) * 100).toFixed(1)
      : '0';
    console.log(`  Webhook completion rate:    ${webhookPct}%`);
  }
  console.log('='.repeat(70));
}

main().catch(console.error);
