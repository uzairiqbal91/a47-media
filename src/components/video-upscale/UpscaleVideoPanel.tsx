"use client";

import { Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { USAGE_BILLING_HREF } from "@/components/usage/UsageMeter";
import { formatUsageDollars } from "@/lib/usage/prices";
import { cn } from "@/lib/utils";
import { upscaleTargetLabel as targetLabel, useUpscaleJob, type UpscaleSourceProp } from "./use-upscale-job";

export type { UpscaleSourceProp } from "./use-upscale-job";

/** ENG-1250 — the Upscale button is shown only where the server routes are switched on too. */
export function videoUpscaleUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_VIDEO_UPSCALE_ENABLED === "true";
}

/** Pick 1080p or 4K → see the price and what is left → confirm. */
export function UpscaleVideoPanel({
  source,
  onFinished,
  className,
}: {
  source: UpscaleSourceProp;
  /** Called with the new library video's id once the upscale is stored. */
  onFinished?: (generationId: string) => void | Promise<void>;
  className?: string;
}) {
  const { phase, error, getQuote, confirm, reset } = useUpscaleJob({ source, onFinished });

  if (phase.kind === "running") {
    const checking = phase.status === "checking";
    return (
      <div className={cn("rounded-md border border-border p-3 text-xs", className)}>
        <p className="flex items-center gap-2 font-medium">
          <Loader2 className="size-3.5 animate-spin" />
          {checking ? "Checking the upscale with Topaz…" : "Upscaling (about 5–6 min)…"}
        </p>
        {!checking && phase.progress != null && phase.progress > 0 && (
          <p className="mt-1 text-muted-foreground">{Math.round(phase.progress)}% done</p>
        )}
        <p className="mt-1 text-muted-foreground">You can close this. It lands in your library when it’s ready.</p>
      </div>
    );
  }

  if (phase.kind === "done") {
    return (
      <p className={cn("rounded-md border border-border p-3 text-xs font-medium", className)}>
        Upscaled video saved to your library.
      </p>
    );
  }

  if (phase.kind === "failed") {
    return (
      <p className={cn("rounded-md border border-destructive/40 p-3 text-xs text-destructive", className)}>
        {phase.message}
      </p>
    );
  }

  if (phase.kind === "quoted" || phase.kind === "starting") {
    const { quote } = phase;
    const left = quote.usageLeftCents;
    const enough = left == null || left >= quote.cents;
    return (
      <div className={cn("rounded-md border border-border p-3 text-xs", className)}>
        <p className="font-medium">
          Upscale to {targetLabel(quote.target)} ({quote.output.width}×{quote.output.height}) · {formatUsageDollars(quote.cents)}
        </p>
        <p className="mt-1 text-muted-foreground">
          From {quote.source.width}×{quote.source.height}
        </p>
        {left != null && (
          <p className="mt-1 text-muted-foreground">You have {formatUsageDollars(left)} left.</p>
        )}
        {error && <p className="mt-1 text-destructive">{error}</p>}
        <div className="mt-2 flex gap-2">
          {enough ? (
            <Button size="sm" onClick={() => void confirm(quote)} disabled={phase.kind === "starting"}>
              {phase.kind === "starting" ? "Starting…" : `Confirm · ${formatUsageDollars(quote.cents)}`}
            </Button>
          ) : (
            <Button size="sm" asChild>
              <Link href={USAGE_BILLING_HREF}>Add extra usage</Link>
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={reset} disabled={phase.kind === "starting"}>
            Cancel
          </Button>
        </div>
        {!enough && left != null && (
          <p className="mt-1 text-muted-foreground">You need {formatUsageDollars(quote.cents - left)} more.</p>
        )}
      </div>
    );
  }

  const quoting = phase.kind === "quoting" ? phase.target : null;
  return (
    <div className={cn("text-xs", className)}>
      <p className="mb-1 flex items-center gap-1.5 font-medium">
        <Sparkles className="size-3.5" /> Upscale (videos up to 60s)
      </p>
      <div className="flex gap-2">
        {(["1080p", "4k"] as const).map((target) => (
          <Button key={target} size="sm" variant="outline" disabled={quoting != null} onClick={() => void getQuote(target)}>
            {quoting === target ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {targetLabel(target)}
          </Button>
        ))}
      </div>
      {error && <p className="mt-1 text-destructive">{error}</p>}
    </div>
  );
}
