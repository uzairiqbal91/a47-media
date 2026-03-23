# Hackathon Logistics Checklist — March 28, 2026

**Venue:** University campus | **Participants:** ~600 (BYOD) | **Setup day:** March 27

---

## WiFi — Check with Campus IT

- [ ] Max concurrent devices supported on event network (need 1,000-1,200)
- [ ] Number of access points (APs) in the event space (need 12-20 for 600 people)
- [ ] Total bandwidth (uplink/downlink) for the building
- [ ] Can they create a **dedicated SSID with shared password** for our event?
- [ ] DHCP pool size — need at least /22 subnet for 1,200 devices
- [ ] **Whitelist these domains** (if campus has content filtering):
  - `*.vercel.app` (our app)
  - `*.supabase.co` (auth, database, storage)
  - `*.volces.com` (BytePlus video CDN)
- [ ] No per-device bandwidth throttling on the event network
- [ ] WebSocket connections allowed (not blocked/proxied by firewall)
- [ ] **Wired ethernet port at the demo/presenter station** (for live projector demo)
- [ ] IT person available on-call during event (phone number, not just email)
- [ ] Network monitoring dashboard access during event

---

## Backup Connectivity

- [ ] Rent 3-5 MiFi hotspots (4G/5G) — use 2+ different carriers
- [ ] Pre-test mobile signal at venue (universities can have weak indoor coverage)
- [ ] Budget 50-100 GB data per hotspot
- [ ] Label hotspots with SSID/password, place at: demo station, judges table, key areas
- [ ] 1 dedicated hotspot for presenter — do NOT share with audience

---

## Live Demo Setup

- [ ] Presenter laptop connected via **wired ethernet** (ask IT) or dedicated MiFi
- [ ] Test projector/screen connection (HDMI adapter?)
- [ ] Pre-load the app, stay logged in, have test prompts ready
- [ ] Backup: screen recording of a successful video generation (in case of live failure)

---

## Power & Physical Setup

- [ ] Power outlets for 600 laptops — need power strips / extension cords
- [ ] Charging stations or power banks for mobile devices
- [ ] Signage: WiFi SSID + password on screen / printed at tables

---

## Supabase Pre-Hackathon Config (Before March 28)

- [x] **Upgrade compute** ✅ Already on Small (400 pooler connections). To upgrade to Medium (600 connections, ~$60/mo more): Project Settings → Compute and Disk → click Medium → confirm. Causes ~2 min restart. Only upgrade if Vercel preview stress tests show connection issues.
- [ ] **Increase Auth rate limits** for signups — Supabase Dashboard → Authentication → Rate Limits. Default limits throttle at just 3 concurrent signups.
- [ ] **⚠️ Disable spend cap (CRITICAL)** — Supabase Dashboard → Project Settings → Compute and Disk → click "Disable spend cap" button. Without this, hitting storage/egress limits returns 500 errors on ALL routes (entire platform down). Do this ASAP.
- [x] **Run migration: add `account_index` column** ✅ (applied Mar 18) — `supabase/migrations/20260318_add_account_index.sql`. Nullable INTEGER column + partial index for multi-account tracking.

---

## BytePlus Multi-Account Setup (Before March 28)

- [ ] **Get 12 API keys from Dylan** — Each separate BytePlus account with 10 concurrent task limit = 120 total capacity
- [ ] **Set `ARK_API_KEYS` on Vercel** — Comma-separated, all 12 keys. E.g. `key1,key2,...,key12`. In Vercel Dashboard → Settings → Environment Variables.
- [x] **Verify multi-account works** ✅ (Mar 18) — Unit test: 9/9 pass. E2E test: 6/6 videos, distributed across 2 accounts. Run `npx tsx scripts/verify-multi-account.ts` and `npx tsx scripts/test-multi-account-local.ts`
- [ ] **Tier 3 stress test** — Submit 10-20 real videos with real keys to confirm account rotation works end-to-end

---

## Pre-Event Testing (March 27 — Setup Day)

- [ ] Connect to event WiFi, verify all domains accessible
- [ ] Submit a test AI video from the venue WiFi — full flow works?
- [ ] Test mobile hotspot signal strength in the room
- [ ] Verify projector + presenter connectivity
- [ ] Count APs visible in the room (WiFi analyzer app)
- [ ] Check power outlet locations, plan extension cord placement

---

## Day-Of Monitoring

- [ ] Campus IT on standby (phone contact)
- [ ] MiFi devices charged and ready
- [ ] Monitor: Supabase dashboard, Vercel analytics, BytePlus console
- [ ] Have backup WiFi SSIDs ready to announce if primary degrades
- [ ] Threshold to switch: latency > 5s or visible page load failures

---

## Team Contacts

| Role | Name | Phone |
|------|------|-------|
| Campus IT contact | _TBD_ | _TBD_ |
| A47 backend (Ken) | | |
| Event organizer | _TBD_ | _TBD_ |
| BytePlus support | _TBD_ | _TBD_ |
