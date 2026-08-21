# DashScope TTS Pricing Calibration

**Status:** Pending production-linked measurement

This record is the controlled calibration plan for the Singapore Model Studio account. It must
only be updated with values copied from the Model Studio billing console after the benchmark
script has run successfully. No rate is assumed from Alibaba's public documentation.

## Benchmark

- Model: `qwen3-tts-flash`
- Endpoint: existing Singapore/international DashScope synthesis endpoint in
  `src/lib/ai/dashscope-tts.ts`
- Voices: Neil, Cherry, Aiden
- Text: the fixed English text exported by
  `scripts/measure-dashscope-stock-voice-cost.ts`
- Deadline: one 240-second deadline for all three runs; a run is not started with less than 30
  seconds remaining
- Output record: model, voice, request ID, UTC timestamp, input character count, billable word
  count, WAV duration, and byte size

## Console record (manual external gate)

| Voice | Request ID | UTC timestamp | Account charge (SGD/USD) |
|---|---|---|---:|
| Neil | Pending | Pending | Pending |
| Cherry | Pending | Pending | Pending |
| Aiden | Pending | Pending | Pending |

**Measured total:** Pending

**Measurement date:** Pending

## Credit-rate calculation

`wordsPerCredit` remains unassigned until the approved commercial margin is applied to the
measured account charge. The calculation must document the measured total, the selected package
value per credit, the approved margin, rounding to an integer, and the resulting customer rate.

The Model Studio billing-console action is still required. This document intentionally contains
no measured rate and does not enable DashScope billing.
