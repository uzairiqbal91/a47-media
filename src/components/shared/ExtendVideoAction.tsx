"use client";

import { useState } from "react";
import { FastForward } from "lucide-react";
import { PreviewActionButton } from "@/components/shared/PreviewControls";
import { UsageCostHint } from "@/components/usage/UsageCostHint";
import { overflowConfirmCopy } from "@/lib/ai/seedance-face-route";
import { newSubmitKey, postGenerationSubmit } from "@/lib/media/submit-generation";
import { EXTEND_LENGTHS, type ExtendLength } from "@/lib/power-studio/extend-graph";
import {
  EXTEND_DIRECTIONS,
  SIDE_CARD_EXTEND_RESOLUTION,
  type ExtendDirection,
  extendBlockedReason,
  extendVideoRequest,
  seedanceExtendCredits,
} from "@/lib/power-studio/video-extend";
import { formatUsageDollars } from "@/lib/usage/prices";
import { cn } from "@/lib/utils";
import { PlainButton } from "@/components/ui/plain-button";

type ExtendableVideo = {
  id: string;
  status: string;
  mediaUrl?: string | null;
  durationSeconds?: number | null;
  videoOptions?: Record<string, unknown> | null;
};

/** The clip's length: measured when known, else the length it was ordered at. The server measures it again before the job starts. */
function clipSeconds(item: ExtendableVideo): number | null {
  if (typeof item.durationSeconds === "number" && item.durationSeconds > 0) return item.durationSeconds;
  const ordered = item.videoOptions?.duration;
  return typeof ordered === "number" && ordered > 0 ? ordered : null;
}

type Props = {
  item: ExtendableVideo;
  /** Fired with the new video's id once the extend job is accepted. */
  onStarted?: (videoId: string) => void | Promise<void>;
  tone?: "live" | "stage";
};

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/** "Extend video" in the video side card: Seedance 2.5 adds 5 or 10 new seconds after (Sequel) or before (Prequel) a finished video. */
export function ExtendVideoAction({ item, onStarted, tone = "live" }: Props) {
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<ExtendDirection>("sequel");
  const [seconds, setSeconds] = useState<ExtendLength>(5);
  const [prompt, setPrompt] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  const knownSeconds = clipSeconds(item);
  const blocked = extendBlockedReason({ ...item, durationSeconds: knownSeconds });
  const cents = knownSeconds ? seedanceExtendCredits(seconds, knownSeconds, SIDE_CARD_EXTEND_RESOLUTION) : null;
  const muted = tone === "stage" ? "text-stage-muted" : "text-muted-foreground";
  const chosen = EXTEND_DIRECTIONS.find(option => option.value === direction) ?? EXTEND_DIRECTIONS[0];

  const start = async () => {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const sourceRes = await fetch(`/api/v1/ai-videos/${item.id}/extend-source`, { method: "POST" });
      const source = await readJson(sourceRes);
      if (!sourceRes.ok || typeof source.url !== "string" || typeof source.durationSec !== "number") {
        setError(typeof source.error === "string" ? source.error : "Could not prepare this video.");
        return;
      }
      let body: Record<string, unknown> = extendVideoRequest({
        prompt: prompt.trim().slice(0, 5_000) || chosen.defaultPrompt,
        direction,
        newSeconds: seconds,
        clipUrl: source.url,
        clipSeconds: source.durationSec,
      });
      const submitKey = newSubmitKey();
      const post = () => postGenerationSubmit("/api/v1/ai-videos", body, submitKey);
      let res = await post();
      if (res.status === 409) {
        const quote = await readJson(res.clone());
        if (
          quote.needsOverflowConfirm === true
          && typeof quote.credits === "number"
          && (quote.vendor === "higgsfield" || quote.vendor === "fal")
          && window.confirm(overflowConfirmCopy(quote.credits, quote.vendor))
        ) {
          body = { ...body, confirmOverflowCredits: quote.credits };
          res = await post();
        }
      }
      const result = await readJson(res);
      if (!res.ok) {
        setError(res.status === 402 ? "Not enough usage left to extend this video." : typeof result.error === "string" ? result.error : "Could not start the extension.");
        return;
      }
      const newId = Array.isArray(result.ids) && typeof result.ids[0] === "string" ? result.ids[0] : typeof result.id === "string" ? result.id : null;
      setStarted(true);
      setOpen(false);
      if (newId) await onStarted?.(newId);
    } catch {
      setError("Could not start the extension.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="mt-2">
      <PreviewActionButton
        action={{
          label: "Extend video",
          icon: FastForward,
          onSelect: () => { setOpen(value => !value); setError(null); },
          disabled: Boolean(blocked) || starting,
        }}
        variant="outline"
      />
      {blocked && <p className={cn("mt-1 text-center text-xs", muted)}>{blocked}</p>}
      {started && !open && (
        <p role="status" className={cn("mt-1 text-center text-xs", muted)}>
          Extending. The new seconds will appear as a new video in your list.
        </p>
      )}
      {open && !blocked && (
        <div className="mt-2 space-y-3 rounded-2xl border border-border/60 p-3">
          <div role="radiogroup" aria-label="Direction" className="grid grid-cols-2 gap-2">
            {EXTEND_DIRECTIONS.map(option => (
              <PlainButton
                key={option.value}
                type="button"
                role="radio"
                aria-checked={direction === option.value}
                onClick={() => setDirection(option.value)}
                className={cn(
                  "min-h-11 rounded-control border px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  direction === option.value ? "border-primary" : "border-border",
                )}
              >
                <span className={cn("block text-sm font-medium", direction === option.value && "text-primary")}>{option.label}</span>
                <span className={cn("block text-xs", muted)}>{option.hint}</span>
              </PlainButton>
            ))}
          </div>
          <div role="radiogroup" aria-label="New seconds" className="grid grid-cols-2 gap-2">
            {EXTEND_LENGTHS.map(length => (
              <PlainButton
                key={length}
                type="button"
                role="radio"
                aria-checked={seconds === length}
                onClick={() => setSeconds(length)}
                className={cn(
                  "min-h-11 rounded-control border text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  seconds === length ? "border-primary text-primary" : "border-border",
                )}
              >
                +{length}s
              </PlainButton>
            ))}
          </div>
          <label className="block">
            <span className={cn("text-xs font-medium", muted)}>{chosen.defaultPrompt} (optional)</span>
            <textarea
              value={prompt}
              maxLength={5_000}
              rows={2}
              placeholder={chosen.defaultPrompt}
              onChange={event => setPrompt(event.target.value)}
              className={cn(
                "mt-1 w-full rounded-control border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tone === "stage"
                  ? "border-stage-foreground/15 bg-stage-foreground/[0.06] text-stage-foreground placeholder:text-stage-muted"
                  : "border-input bg-background text-foreground",
              )}
            />
          </label>
          <PreviewActionButton
            action={{
              label: starting ? "Starting…" : cents != null ? `Extend +${seconds}s · ${formatUsageDollars(cents)}` : `Extend +${seconds}s`,
              icon: FastForward,
              onSelect: () => void start(),
              disabled: starting,
            }}
            variant="default"
          />
          <p className={cn("text-center type-micro", muted)}>
            You get the new seconds as their own video. The original stays.
          </p>
          {cents != null && <UsageCostHint cents={cents} className={cn("text-center", muted)} />}
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-center text-xs text-destructive">{error}</p>}
    </div>
  );
}
