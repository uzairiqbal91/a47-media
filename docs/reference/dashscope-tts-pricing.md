# DashScope TTS Pricing Calibration

**Status:** Approved customer pricing — 2026-08-21

Alibaba's Singapore/International pricing lists `qwen3-tts-flash` at USD 0.10 per 10,000 input
characters, with output audio free. A47's approved customer price is 1 credit per 1,500 billable
input characters, rounded up with a minimum 1-credit charge. The optional benchmark remains useful for validating observed account
charges, but it is not required to establish this public list-price policy.

## Benchmark

- Model: `qwen3-tts-flash`
- Endpoint: existing Singapore/international DashScope synthesis endpoint in
  `src/lib/ai/dashscope-tts.ts`
- Voices: Neil, Cherry, Aiden
- Text: the fixed English text exported by
  `scripts/measure-dashscope-stock-voice-cost.ts`
- Deadline: one 240-second deadline for all three runs; a run is not started with less than 30
  seconds remaining
- Output record: model, voice, request ID, UTC timestamp, billable input-character count, WAV
  duration, and byte size

## Optional account verification

| Voice | Request ID | UTC timestamp | Account charge (SGD/USD) |
|---|---|---|---:|
| Neil | Pending | Pending | Pending |
| Cherry | Pending | Pending | Pending |
| Aiden | Pending | Pending | Pending |

**Measured total:** Pending

**Measurement date:** Pending

## Credit-rate calculation

The model configuration charges one credit for each started 1,500 billable input-character block.
At the public list price, a full 1,500-character block costs roughly USD 0.015. One A47 credit
sells for USD 0.167–0.250 by package, leaving capacity for storage, retries, payment fees, and
support.

Official pricing: https://www.alibabacloud.com/help/en/model-studio/model-pricing
