"use client";

import { useEffect, useRef, useState } from "react";
import { useOptionalCreditBalance } from "@/components/credits/credit-balance-context";

export type UpscaleSourceProp = { generationId: string } | { uploadUrl: string };
export type UpscaleTarget = "1080p" | "4k";

/** A Topaz model and its settings (src/lib/ai/topaz-models.ts). Omitted = Proteus. */
export type UpscaleModelChoice = { model: string; settings: Record<string, string | number> };

export interface UpscaleQuote {
  cents: number;
  target: UpscaleTarget;
  modelId: string;
  /** What was quoted, sent again on confirm so the charge is for the same job. */
  choice?: UpscaleModelChoice;
  durationSec: number;
  source: { width: number; height: number };
  output: { width: number; height: number };
  etaSeconds: number | null;
  usageLeftCents: number | null;
}

export type UpscalePhase =
  | { kind: "idle" }
  | { kind: "quoting"; target: UpscaleTarget }
  | { kind: "quoted"; quote: UpscaleQuote }
  | { kind: "starting"; quote: UpscaleQuote }
  | { kind: "running"; id: string; status: string; progress: number | null }
  | { kind: "done"; generationId: string | null }
  | { kind: "failed"; message: string };

const POLL_MS = 10_000;

export function upscaleTargetLabel(target: UpscaleTarget): string {
  return target === "4k" ? "4K" : "1080p";
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/**
 * ENG-1250 — quote → confirm → poll one Topaz upscale. The price shown is a fresh Topaz quote; the
 * server quotes again on confirm and answers 409 with the new price if it went up.
 */
export function useUpscaleJob({
  source,
  resumeId,
  onStarted,
  onFinished,
  onFailed,
}: {
  source: UpscaleSourceProp | null;
  /** An upscale already in flight (saved by the caller); polling resumes on it. */
  resumeId?: string | null;
  /** Called once the upscale is charged and submitted, so a caller can save its id. */
  onStarted?: (upscaleId: string, quote: UpscaleQuote) => void;
  /** Called with the new library video's id once the upscale is stored. */
  onFinished?: (generationId: string) => void | Promise<void>;
  onFailed?: () => void;
}) {
  const [phase, setPhase] = useState<UpscalePhase>(
    resumeId ? { kind: "running", id: resumeId, status: "processing", progress: null } : { kind: "idle" },
  );
  const [error, setError] = useState<string | null>(null);
  const credit = useOptionalCreditBalance();
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;

  const getQuote = async (target: UpscaleTarget, choice?: UpscaleModelChoice) => {
    if (!source) return;
    setError(null);
    setPhase({ kind: "quoting", target });
    try {
      const res = await fetch("/api/v1/video-upscales/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...source, target, ...choice }),
      });
      const body = await readJson(res);
      if (!res.ok) {
        setPhase({ kind: "idle" });
        setError(typeof body.error === "string" ? body.error : "Could not get a price.");
        return;
      }
      setPhase({ kind: "quoted", quote: { ...(body as unknown as UpscaleQuote), choice } });
    } catch {
      setPhase({ kind: "idle" });
      setError("Could not get a price.");
    }
  };

  const confirm = async (quote: UpscaleQuote) => {
    if (!source) return;
    setError(null);
    setPhase({ kind: "starting", quote });
    try {
      const res = await fetch("/api/v1/video-upscales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...source, target: quote.target, ...quote.choice, shownCents: quote.cents }),
      });
      const body = await readJson(res);
      if (res.status === 409 && typeof body.cents === "number") {
        setPhase({ kind: "quoted", quote: { ...quote, cents: body.cents } });
        setError("The price changed. Check it and confirm again.");
        return;
      }
      if (res.status === 402) {
        setPhase({ kind: "quoted", quote });
        setError("Not enough usage left for this upscale.");
        return;
      }
      if (!res.ok || typeof body.id !== "string") {
        setPhase({ kind: "quoted", quote });
        setError(typeof body.error === "string" ? body.error : "Could not start the upscale.");
        return;
      }
      void credit?.refresh();
      onStarted?.(body.id, quote);
      setPhase({ kind: "running", id: body.id, status: String(body.status ?? "processing"), progress: null });
    } catch {
      setPhase({ kind: "quoted", quote });
      setError("Could not start the upscale.");
    }
  };

  const reset = () => {
    setPhase({ kind: "idle" });
    setError(null);
  };

  const runningId = phase.kind === "running" ? phase.id : null;
  useEffect(() => {
    if (!runningId) return;
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/v1/video-upscales/${runningId}`);
        const body = await readJson(res);
        if (stopped || !res.ok) return;
        if (body.status === "completed") {
          const generationId = typeof body.resultGenerationId === "string" ? body.resultGenerationId : null;
          setPhase({ kind: "done", generationId });
          if (generationId) await finishedRef.current?.(generationId);
          return;
        }
        if (body.status === "failed") {
          void credit?.refresh();
          setPhase({ kind: "failed", message: "The upscale failed. Your usage was returned." });
          failedRef.current?.();
          return;
        }
        setPhase({
          kind: "running",
          id: runningId,
          status: String(body.status),
          progress: typeof body.progress === "number" ? body.progress : null,
        });
      } catch {
        // The next tick tries again.
      }
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // credit is read only to refresh the meter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningId]);

  return { phase, error, getQuote, confirm, reset };
}
