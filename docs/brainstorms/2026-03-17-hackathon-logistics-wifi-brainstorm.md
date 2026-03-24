---
title: Hackathon Logistics — WiFi, Network & On-Site Support
topic: hackathon-logistics
date: 2026-03-17
status: active
approach: checklist-driven
---

# Hackathon Logistics — WiFi, Network & On-Site Support

## What We're Addressing

Physical logistics for the March 28, 2026 hackathon at a university campus with ~600 BYOD participants. Focus on WiFi reliability, network capacity, and what to coordinate with campus IT before the event.

## Why This Matters

The entire product demo depends on internet connectivity. 600 people generating AI videos = constant upstream/downstream traffic. Campus WiFi that works for 30 students in a lecture hall may buckle under 1,000+ simultaneous devices all hitting cloud APIs.

## Key Decisions

1. **Venue is university campus** — campus WiFi, not our own infrastructure
2. **BYOD** — expect 1,000-1,200 devices (laptop + phone per person)
3. **Have an IT contact** — can coordinate network provisioning in advance
4. **Mobile hotspots as backup** — MiFi devices for redundancy if campus WiFi degrades

---

## WiFi Checklist — What to Check with Campus IT

### Capacity & Infrastructure

- [ ] **Max concurrent devices on the event WiFi network** — campus networks often cap at 200-500 per AP zone. Need to confirm the specific room/hall capacity
- [ ] **Number of access points (APs) in the event space** — ideally 1 AP per 30-50 users for good performance. For 600 people, need 12-20 APs
- [ ] **Bandwidth allocation** — what's the total uplink/downlink for the building? Shared with other campus traffic or dedicated?
- [ ] **Can they provision a dedicated SSID/VLAN** for the hackathon? Isolates our traffic from general campus use
- [ ] **DHCP pool size** — if the subnet is /24 (254 addresses), it won't handle 1,200 devices. Need at least /22 or multiple subnets
- [ ] **NAT/firewall throttling** — some campus firewalls throttle per-device bandwidth or block certain ports. Verify WebSocket and HTTPS traffic isn't throttled

### Authentication Method

- [ ] **How do participants connect?** Options:
  - Shared password (simplest — put on screen, everyone joins)
  - Captive portal (friction — 600 people hitting a login page simultaneously can crash the portal)
  - Guest accounts (best but requires IT prep — bulk-create guest credentials)
  - eduroam (only works if participants have university affiliations)
- [ ] **Recommendation**: Request a **dedicated SSID with shared password** — lowest friction, easiest to support on the day

### Content Filtering & Firewalls

- [ ] **Does the campus filter content?** Some universities block video streaming, "entertainment" sites, or specific CDN domains
- [ ] **BytePlus CDN domains whitelisted?** Our video downloads come from `*.volces.com` — must not be blocked
- [ ] **Supabase domains accessible?** `*.supabase.co` for auth, DB, storage
- [ ] **Vercel domains accessible?** `*.vercel.app` for the app itself
- [ ] **WebSocket support** — some campus firewalls block or proxy WebSocket connections (affects Supabase realtime if we use it)

### Day-of Monitoring

- [ ] **Can IT monitor the network during the event?** Having someone from IT on-call or in the room is invaluable
- [ ] **Ask for a dashboard or status page** to monitor AP health, connected clients, bandwidth usage in real-time
- [ ] **Get IT emergency contact** — phone number, not just email, for day-of escalation

---

## Mobile Hotspot Backup Plan

### What to Prepare

- [ ] **Rent 3-5 MiFi devices** (4G/5G portable hotspots) — each supports 10-15 simultaneous connections
- [ ] **Pre-test coverage** at the venue — mobile signal can be weak inside university buildings (thick walls, basements)
- [ ] **Carrier diversity** — use at least 2 different carriers to hedge against one carrier's congestion
- [ ] **Data plans** — 600 people generating videos = heavy traffic. Budget at least 50-100 GB per hotspot for 4 hours
- [ ] **Label hotspots** with SSID/password and place at key tables (demo stations, judges, presenters)

### When to Switch

- Define a threshold: if campus WiFi latency > 5s or packet loss > 10%, announce backup SSIDs
- Have the hotspot SSIDs and passwords ready on a slide or printed cards

---

## Network-Aware App Considerations

Things to verify in the A47 app given potentially unreliable WiFi:

- [ ] **Offline/slow connection handling** — does the UI show a clear "no connection" state or does it silently fail?
- [ ] **Retry on network error** — video submissions should retry on network timeout, not just API errors
- [ ] **Large file transfers** — video downloads (20-100 MB) from BytePlus to Supabase happen server-side (Vercel), so participant WiFi quality doesn't affect this. Good.
- [ ] **Client-side polling resilience** — if a poll request fails due to WiFi drop, does it retry or stop? Verify `AiVideoStudio.tsx` handles `fetch` failures gracefully
- [ ] **Reduce client payload size** — video list pagination is already `.limit(50)`, good

---

## Timeline

| When | Action |
|------|--------|
| **Now (Mar 17)** | Send checklist to IT contact, request dedicated SSID |
| **Mar 20-21** | Get answers back from IT, order MiFi devices if needed |
| **Mar 24-25** | Visit venue if possible — test WiFi, count APs, check mobile signal |
| **Mar 27 (day before)** | Final smoke test: connect to event WiFi, run the app, submit a test video |
| **Mar 28 (day of)** | IT on standby, MiFi charged and ready, monitor network dashboard |

---

## Resolved Questions

1. **Setup day?** → **Yes, Mar 27** — use this to test WiFi, verify AP count, run smoke test
2. **Live demo?** → **Yes, on projector** — presenter MUST have guaranteed connectivity. Request **wired ethernet** from IT for the demo station. If not available, use a dedicated MiFi hotspot for the presenter only.

## Open Questions

1. **Are there power outlets for all participants?** 600 laptops = significant power draw — may need power strips / extension cords

---

## Related Docs

- [Hackathon load scaling](2026-03-11-hackathon-load-scaling-brainstorm.md) — backend infrastructure
- [Hackathon scaling risks](2026-03-12-hackathon-scaling-risks-brainstorm.md) — abuse prevention, rate limits
- [Hackathon stress test](2026-03-13-hackathon-stress-test-brainstorm.md) — 3-tier load testing plan
