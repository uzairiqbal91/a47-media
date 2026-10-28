"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalCreditBalance } from "@/components/credits/credit-balance-context";
import type { ReframeMode, ReframeResolution } from "@/lib/video-reframe/reframe-shape";

export type ReframeSourceProp = { generationId: string } | { uploadUrl: string };

export interface ReframeRequestChoice {
  mode: ReframeMode;
  aspectRatio: string;
  resolution: ReframeResolution;
  /** AI fill: the prompt (empty = written for you). Crop: who to follow. */
  prompt: string;
  position: { x: number; y: number } | null;
}

export interface ReframeQuote {
  cents: number;
  mode: ReframeMode;
  aspectRatio: string;
  providerAspectRatio: string | null;
  resolution: ReframeResolution | null;
  durationSec: number;
  source: { width: number; height: number };
  output: { width: number; height: number };
  direction: string;
  prompt: string | null;
  cropRunsLeft: number | null;
  usageLeftCents: number | null;
  /** A still of the source, for the crop box. */
  poster: string | null;
  /** The choice this quote is for. */
  choice: ReframeRequestChoice;
}

export type ReframePhase =
  | { kind: "idle" }
  | { kind: "quoting" }
  | { kind: "quoted"; quote: ReframeQuote }
  | { kind: "starting"; quote: ReframeQuote }
  | { kind: "running"; id: string; status: string }
  | { kind: "done"; generationId: string | null }
  | { kind: "failed"; message: string };

const POLL_MS = 10_000;
/**
 * A job id the server still does not know this long after the run began never started (the start
 * call was cut off, or refused before the job was saved). The job is saved before any charge, so
 * nothing was charged. Longer than the slowest start: a 4K60 copy for Luma takes about 2 min.
 */
const NEVER_STARTED_MS = 6 * 60_000;

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

function body(source: ReframeSourceProp, choice: ReframeRequestChoice, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    ...source,
    mode: choice.mode,
    aspectRatio: choice.aspectRatio,
    resolution: choice.resolution,
    prompt: choice.prompt.trim() || undefined,
    position: choice.position ?? undefined,
    ...extra,
  });
}

/**
 * ENG-1249 — quote → confirm → (poll) one reframe. Crop and follow finishes inside the start call;
 * AI fill is charged and sent to fal, then polled. The server re-prices on confirm and answers 409
 * with the new price if it went up.
 *
 * On the canvas the Inspector quotes and confirms (`poll: false`) and the block polls the job id it
 * is given, so a run keeps going when the Inspector closes.
 */
export function useReframeJob({
  source,
  resumeId,
  resumeStartedAt,
  onStarting,
  onStartFailed,
  onStarted,
  onFinished,
  onFailed,
  poll = true,
}: {
  source: ReframeSourceProp | null;
  resumeId?: string | null;
  /** When the resumed run began (ISO), to tell a run that never started from a slow one. */
  resumeStartedAt?: string | null;
  poll?: boolean;
  /** AI fill: the job id picked here, before the server is called, so it can be saved first. */
  onStarting?: (reframeId: string, quote: ReframeQuote) => void;
  /** AI fill: the server refused the start (nothing was charged); undo what onStarting saved. */
  onStartFailed?: () => void;
  onStarted?: (reframeId: string, quote: ReframeQuote) => void;
  onFinished?: (generationId: string) => void | Promise<void>;
  onFailed?: () => void;
}) {
  const [phase, setPhase] = useState<ReframePhase>(
    resumeId ? { kind: "running", id: resumeId, status: "processing" } : { kind: "idle" },
  );
  const [error, setError] = useState<string | null>(null);
  /** The server's refusal code (e.g. `too_long`, `too_heavy`) for the last quote. */
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const credit = useOptionalCreditBalance();
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  // A newer quote, a reset, or a start drops an older quote response so it can't set the price.
  const quoteEpoch = useRef(0);
  // One start at a time. A second click while the request is open must not send another charge.
  const confirming = useRef(false);

  const getQuote = async (choice: ReframeRequestChoice) => {
    if (!source) return;
    const ticket = ++quoteEpoch.current;
    setError(null);
    setErrorCode(null);
    setPhase({ kind: "quoting" });
    try {
      const res = await fetch("/api/v1/video-reframes/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body(source, choice),
      });
      const json = await readJson(res);
      if (ticket !== quoteEpoch.current) return;
      if (!res.ok) {
        setPhase({ kind: "idle" });
        setError(typeof json.error === "string" ? json.error : "Could not get a price.");
        setErrorCode(typeof json.code === "string" ? json.code : null);
        return;
      }
      setPhase({ kind: "quoted", quote: { ...(json as unknown as ReframeQuote), choice } });
    } catch {
      if (ticket !== quoteEpoch.current) return;
      setPhase({ kind: "idle" });
      setError("Could not get a price.");
    }
  };

  const confirm = async (quote: ReframeQuote, prompt: string) => {
    if (!source || confirming.current) return;
    confirming.current = true;
    quoteEpoch.current += 1;
    setError(null);
    setPhase({ kind: "starting", quote });
    const choice = { ...quote.choice, prompt: quote.mode === "ai_fill" ? prompt : quote.choice.prompt };
    // AI fill: pick the job id here and let the block save it now, so a reload while the server
    // prepares the clip (seconds, up to ~2 min at 4K60) still finds the run.
    const reframeId = quote.mode === "ai_fill" ? crypto.randomUUID() : null;
    if (reframeId) onStarting?.(reframeId, quote);
    const refused = () => {
      if (reframeId) onStartFailed?.();
    };
    try {
      const res = await fetch("/api/v1/video-reframes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body(source, choice, reframeId ? { shownCents: quote.cents, reframeId } : { shownCents: quote.cents }),
      });
      const json = await readJson(res);
      if (!res.ok) refused();
      if (res.status === 409 && typeof json.cents === "number") {
        setPhase({ kind: "quoted", quote: { ...quote, cents: json.cents } });
        setError("The price changed. Check it and confirm again.");
        return;
      }
      if (res.status === 402) {
        setPhase({ kind: "quoted", quote });
        setError("Not enough usage left for this reframe.");
        return;
      }
      if (!res.ok || typeof json.id !== "string") {
        setPhase({ kind: "quoted", quote });
        setError(typeof json.error === "string" ? json.error : "Could not start the reframe.");
        return;
      }
      onStarted?.(json.id, quote);
      if (json.status === "completed") {
        const generationId = typeof json.resultGenerationId === "string" ? json.resultGenerationId : null;
        setPhase({ kind: "done", generationId });
        if (generationId) await finishedRef.current?.(generationId);
        return;
      }
      void credit?.refresh();
      setPhase({ kind: "running", id: json.id, status: String(json.status ?? "processing") });
    } catch {
      // No answer (network, or the page is going away): the job may have started. The block keeps
      // its id and polls; it gives up only if the server never learns of it.
      setPhase({ kind: "quoted", quote });
      setError("Could not start the reframe.");
    } finally {
      confirming.current = false;
    }
  };

  const reset = useCallback(() => {
    quoteEpoch.current += 1;
    setPhase({ kind: "idle" });
    setError(null);
    setErrorCode(null);
  }, []);

  // A job started elsewhere (the Inspector) is picked up here.
  useEffect(() => {
    if (!resumeId) return;
    setPhase(current => (current.kind === "running" && current.id === resumeId ? current : { kind: "running", id: resumeId, status: "processing" }));
  }, [resumeId]);

  const runningId = poll && phase.kind === "running" ? phase.id : null;
  const startedAtRef = useRef(resumeStartedAt);
  startedAtRef.current = resumeStartedAt;
  useEffect(() => {
    if (!runningId) return;
    let stopped = false;
    const watchedSince = Date.now();
    const tick = async () => {
      try {
        const res = await fetch(`/api/v1/video-reframes/${runningId}`);
        const json = await readJson(res);
        if (stopped) return;
        if (res.status === 404) {
          const began = startedAtRef.current ? Date.parse(startedAtRef.current) : NaN;
          if (Date.now() - (Number.isFinite(began) ? began : watchedSince) > NEVER_STARTED_MS) {
            setPhase({ kind: "failed", message: "This reframe didn't start. You weren't charged." });
            failedRef.current?.();
          }
          return;
        }
        if (!res.ok) return;
        if (json.status === "completed") {
          const generationId = typeof json.resultGenerationId === "string" ? json.resultGenerationId : null;
          setPhase({ kind: "done", generationId });
          if (generationId) await finishedRef.current?.(generationId);
          return;
        }
        if (json.status === "failed") {
          void credit?.refresh();
          setPhase({
            kind: "failed",
            message: json.refunded ? "The AI fill failed. Your usage was returned." : "The reframe failed.",
          });
          failedRef.current?.();
          return;
        }
        setPhase({ kind: "running", id: runningId, status: String(json.status) });
      } catch {
        // The next tick tries again.
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // credit is read only to refresh the meter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningId]);

  return { phase, error, errorCode, getQuote, confirm, reset };
}
