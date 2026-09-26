"use client";

import { useEffect, useState } from "react";
import {
  ImageIcon,
  Minus,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  Square,
  Video,
} from "lucide-react";
import { InspirationPlaceholder } from "@/components/dashboard/InspirationPlaceholder";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type {
  AudioScenePromptPart,
  AudioSceneReferenceSelection,
} from "@/lib/ai/audio-scene-model";
import { maxBatchFor, VALID_GPT_SIZES } from "@/lib/ai/ai-image-models";
import { AI_VIDEO_MODELS } from "@/lib/ai/ai-video-models";
import { cn } from "@/lib/utils";
import type { InspirationItem } from "@/lib/dashboard/inspiration-catalog";

export type InspirationVariation = {
  mode: "image" | "video";
  prompt: string;
  shape: string;
  count: number;
  referenceUrl?: string;
  model?: string;
  options?: Record<string, unknown>;
} | {
  mode: "sound-scene";
  prompt: string;
  durationSeconds: number;
  promptParts: AudioScenePromptPart[];
  references: AudioSceneReferenceSelection[];
  referenceLabels: Record<string, string>;
};
interface InspirationVariationSheetProps {
  item: InspirationItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate?: (variation: InspirationVariation) => void;
  onStartFromScratch?: (mode: "image" | "video" | "sound-scene") => void;
}
const IMAGE_SHAPES = VALID_GPT_SIZES;
const VIDEO_SHAPES = AI_VIDEO_MODELS[
  "seedance-2-0"
].options.ratio.choices.filter((shape) => shape !== "adaptive");

function initialShape(item: InspirationItem): string {
  const ratio = item.videoPrefill?.ratio;
  if (item.videoPrefill) {
    return ratio && (VIDEO_SHAPES as readonly string[]).includes(ratio) ? ratio : "16:9";
  }
  return item.type === "image" ? "1:1" : "16:9";
}
const shapeLabel = (shape: string) =>
  shape === "1:1"
    ? "Square (1:1)"
    : shape === "9:16"
      ? "Portrait (9:16)"
      : shape === "16:9"
        ? "Landscape (16:9)"
        : shape;

function ShapeIcon({ shape }: { shape: string }) {
  if (shape === "9:16") return <RectangleVertical aria-hidden="true" />;
  if (shape === "16:9") return <RectangleHorizontal aria-hidden="true" />;
  return <Square aria-hidden="true" />;
}

export function InspirationVariationSheet({
  item,
  open,
  onOpenChange,
  onCreate,
  onStartFromScratch,
}: InspirationVariationSheetProps) {
  const [mode, setMode] = useState<"image" | "video">("image");
  const [prompt, setPrompt] = useState("");
  const [shape, setShape] = useState("1:1");
  const [count, setCount] = useState(1);
  useEffect(() => {
    if (item) {
      if (item.videoPrefill) setMode('video');
      else if (item.type !== 'audio') setMode(item.type);
      setPrompt(item.prompt);
      setShape(initialShape(item));
      setCount(1);
    }
  }, [item]);
  if (!item) return null;
  const isAudio = item.type === 'audio';
  const shapes = mode === "image" ? IMAGE_SHAPES : VIDEO_SHAPES;
  const maxCount = maxBatchFor("seedream");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        overlayClassName="bg-black/70 backdrop-blur-[3px]"
        className="theme-creator grid max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1240px] grid-rows-[minmax(180px,34vh)_minmax(0,1fr)] gap-0 overflow-hidden rounded-[24px] border-0 bg-card p-0 shadow-[0_28px_90px_rgba(0,0,0,0.32)] sm:rounded-[28px] lg:h-[min(780px,calc(100dvh-3rem))] lg:grid-cols-[minmax(0,1.7fr)_minmax(360px,0.9fr)] lg:grid-rows-1 [&>button]:right-4 [&>button]:top-4 [&>button]:z-20 [&>button]:rounded-full [&>button]:border [&>button]:border-border [&>button]:bg-card/90 [&>button]:opacity-100 [&>button]:backdrop-blur-sm lg:[&>button]:right-5 lg:[&>button]:top-5"
      >
        <section
          aria-label="Inspiration preview"
          className="relative min-h-0 overflow-hidden bg-neutral-950"
        >
          <InspirationPlaceholder
            type={item.type}
            title={item.title}
            alt={item.alt}
            previewSrc={item.type === 'audio' ? undefined : item.previewSrc}
            posterSrc={item.posterSrc}
            width={item.width}
            height={item.height}
            showDetails={false}
            className="h-full !aspect-auto rounded-none"
            mediaClassName="object-cover group-hover:scale-100"
          />
          {isAudio && <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 pb-5 pt-14 sm:px-6">
            <audio aria-label={`Play ${item.title}`} src={item.audioSrc} controls preload="none" className="h-11 w-full" />
          </div>}
        </section>

        <section className="flex min-h-0 flex-col bg-[hsl(var(--card))]">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-16 sm:px-7 sm:pb-7 lg:px-8 lg:pb-8 lg:pt-8">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
              Inspiration
            </p>
            <DialogTitle
              className="mt-2 pr-10 text-2xl font-semibold leading-tight tracking-[-0.025em] sm:text-[28px]"
              style={{ fontFamily: 'var(--font-inter), Inter, sans-serif' }}
            >
              {item.title}
            </DialogTitle>
            <DialogDescription className="mt-2 max-w-sm leading-relaxed">
              {isAudio
                ? 'Listen to the finished scene, then open the exact prompt in Sound Scene to make it your own.'
                : 'Use this as a starting point. Adjust the prompt or settings and make it your own.'}
            </DialogDescription>

            <div className="mt-6 space-y-2">
              <label htmlFor="variation-prompt" className="text-sm font-semibold text-foreground">
                {isAudio ? 'Prompt used' : 'Your variation'}
              </label>
              <textarea
                id="variation-prompt"
                aria-label={isAudio ? 'Prompt used' : undefined}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                readOnly={isAudio}
                className={cn("min-h-24 w-full resize-none rounded-2xl border border-input bg-transparent px-4 py-3 text-sm leading-relaxed focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30", isAudio && "min-h-48 bg-muted/35")}
              />
            </div>

            {isAudio && <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="rounded-full bg-muted px-3 py-1.5">{item.durationSeconds} seconds</span>
              {item.references.map((reference) => <span key={reference.referenceKey} className="rounded-full bg-primary/10 px-3 py-1.5 text-primary">Reference: {reference.label}</span>)}
            </div>}

            {!isAudio && <div role="group" aria-label="Variation settings" className="mt-6 space-y-6">
              <fieldset>
                <legend className="text-sm font-semibold text-foreground">Output</legend>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(["image", "video"] as const).map((option) => {
                    const Icon = option === "image" ? ImageIcon : Video;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={mode === option}
                        onClick={() => {
                          setMode(option);
                          setShape(option === "image" ? "1:1" : "16:9");
                          setCount(1);
                        }}
                        className={cn(
                          "flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          mode === option
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-foreground hover:bg-muted",
                        )}
                      >
                        <Icon aria-hidden="true" />
                        {option}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset>
                <legend className="text-sm font-semibold text-foreground">Format</legend>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {shapes.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setShape(option)}
                      aria-pressed={shape === option}
                      className={cn(
                        "flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        shape === option
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border text-foreground hover:bg-muted",
                      )}
                    >
                      <ShapeIcon shape={option} />
                      {shapeLabel(option)}
                    </button>
                  ))}
                </div>
              </fieldset>

              {mode === "image" && (
                <fieldset className="flex items-center justify-between gap-4">
                  <legend className="sr-only">Quantity</legend>
                  <span className="text-sm font-semibold text-foreground">Quantity</span>
                  <div aria-label="Image quantity" className="flex h-11 items-center overflow-hidden rounded-xl border border-border">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      disabled={count <= 1}
                      onClick={() => setCount((value) => Math.max(1, value - 1))}
                      className="flex h-full w-11 items-center justify-center text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:text-muted-foreground disabled:opacity-40"
                    >
                      <Minus aria-hidden="true" />
                    </button>
                    <span className="flex h-full min-w-12 items-center justify-center border-x border-border text-sm font-semibold" aria-live="polite">
                      {count}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      disabled={count >= maxCount}
                      onClick={() => setCount((value) => Math.min(maxCount, value + 1))}
                      className="flex h-full w-11 items-center justify-center text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:text-muted-foreground disabled:opacity-40"
                    >
                      <Plus aria-hidden="true" />
                    </button>
                  </div>
                </fieldset>
              )}
            </div>}
          </div>

          <div className="flex-shrink-0 px-5 pb-5 sm:px-7 sm:pb-7 lg:px-8 lg:pb-8">
            <Button
              variant="ghost"
              className="mb-2 min-h-11 w-full rounded-full text-muted-foreground hover:text-foreground"
              onClick={() => onStartFromScratch?.(isAudio ? 'sound-scene' : mode)}
            >
              Start from scratch
            </Button>
            <Button
              className="min-h-12 w-full rounded-full text-base"
              onClick={() => onCreate?.(isAudio ? {
                mode: 'sound-scene',
                prompt: item.prompt,
                durationSeconds: item.durationSeconds,
                promptParts: [...item.promptParts],
                references: item.references.map(({ label: _label, ...reference }) => reference),
                referenceLabels: Object.fromEntries(item.references.map((reference) => [reference.referenceKey, reference.label])),
              } : item.videoPrefill && mode === 'video' ? {
                mode: 'video' as const,
                prompt,
                shape,
                count: 1,
                model: item.videoPrefill.model,
                options: {
                  duration: item.videoPrefill.duration,
                  ratio: shape,
                  ...(item.videoPrefill.generateAudio !== null ? { generateAudio: item.videoPrefill.generateAudio } : {}),
                },
              } : {
                mode,
                prompt,
                shape,
                count,
                referenceUrl: item.type === 'video' ? item.posterSrc : item.previewSrc,
              })}
            >
              Create {isAudio ? 'audio' : mode}
            </Button>
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
