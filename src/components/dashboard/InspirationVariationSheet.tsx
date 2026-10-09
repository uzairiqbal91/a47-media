"use client";

import { useEffect, useRef, useState } from "react";
import {
  ImageIcon,
  Minus,
  Pause,
  Play,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  Square,
  Video,
  Volume2,
  VolumeX,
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
import { openShowcaseCanvas } from "@/app/dashboard/showcase-review/actions";
import { modelDisplayTitle } from "@/components/dashboard/CreatorNewDirectionHome";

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
          className="relative min-h-0 overflow-hidden bg-black flex items-center justify-center"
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
            controls={item.type === 'video'}
            className="h-full !aspect-auto rounded-none w-full flex items-center justify-center bg-black"
            mediaClassName={item.type === 'video' ? 'object-contain max-h-full max-w-full bg-black' : 'object-cover group-hover:scale-100'}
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

            {(() => {
              const assetList = item.assets && item.assets.length > 0
                ? item.assets
                : item.referenceUrl
                  ? [{ type: 'image' as const, url: item.referenceUrl, label: 'Reference Image' }]
                  : [];
              if (assetList.length === 0) return null;
              return (
                <div className="mt-5 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    Assets used
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    {assetList.map((asset, index) => (
                      <AssetItem
                        key={index}
                        asset={asset}
                        index={index}
                        fallbackLabel={assetList.length > 1 ? `Asset ${index + 1}` : 'Reference Image'}
                      />
                    ))}
                  </div>
                </div>
              );
            })()}

            <div className="mt-5 space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="variation-prompt" className="text-sm font-semibold text-foreground">
                  {isAudio ? 'Prompt used' : 'Your variation'}
                </label>
                {!isAudio && (
                  <span className="text-[11px] font-medium text-muted-foreground">Prompt used</span>
                )}
              </div>
              <textarea
                id="variation-prompt"
                aria-label={isAudio ? 'Prompt used' : 'Your variation'}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                readOnly={isAudio}
                className={cn("min-h-24 w-full resize-none rounded-2xl border border-input bg-transparent px-4 py-3 text-sm leading-relaxed focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30", isAudio && "min-h-48 bg-muted/35")}
              />
            </div>

            {item.videoPrefill && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-primary/10 px-3 py-1 font-medium text-primary">
                  {modelDisplayTitle(item.videoPrefill.model)}
                </span>
                <span className="rounded-full bg-muted px-3 py-1 text-muted-foreground">{item.videoPrefill.duration}s · {item.videoPrefill.ratio || '16:9'}</span>
              </div>
            )}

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
            {item.id.startsWith('showcase-') ? (
              <form action={openShowcaseCanvas} className="mb-2">
                <input type="hidden" name="id" value={item.id.slice('showcase-'.length)} />
                <input type="hidden" name="prompt" value={prompt} />
                <Button type="submit" variant="outline" className="min-h-11 w-full rounded-full">
                  Open in Power Studio
                </Button>
              </form>
            ) : null}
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
                ...(item.referenceUrl ? { referenceUrl: item.referenceUrl } : {}),
                options: {
                  duration: item.videoPrefill.duration,
                  ratio: shape,
                  ...(item.videoPrefill.generateAudio !== null ? { generateAudio: item.videoPrefill.generateAudio } : {}),
                  ...(item.videoPrefill.options || {}),
                },
              } : {
                mode,
                prompt,
                shape,
                count,
                referenceUrl: item.referenceUrl || (item.type === 'video' ? item.posterSrc : item.previewSrc),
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

function AssetItem({
  asset,
  index: _index,
  fallbackLabel,
}: {
  asset: { type?: "image" | "video"; url: string; label?: string };
  index: number;
  fallbackLabel: string;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const isVideo = asset.type === "video";
  const label = asset.label || fallbackLabel;
  const isEnlarged = isVideo && (isHovered || isPlaying);

  const togglePlay = (e?: React.MouseEvent) => {
    if (!isVideo) return;
    if (e) e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;

    if (isPlaying) {
      video.pause();
      setIsPlaying(false);
      setIsLocked(false);
    } else {
      setIsLocked(true);
      video.play().then(() => {
        setIsPlaying(true);
      }).catch(() => {});
    }
  };

  const handleMouseEnter = () => {
    setIsHovered(true);
    if (!isVideo || isLocked) return;
    const video = videoRef.current;
    if (!video) return;
    video.play().then(() => {
      setIsPlaying(true);
    }).catch(() => {});
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    if (!isVideo || isLocked) return;
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    setIsPlaying(false);
  };

  return (
    <div
      className={cn(
        "group/card flex items-center gap-2.5 rounded-xl border border-border bg-muted/40 p-1.5 pr-3 shadow-xs transition-all duration-300 ease-out",
        isVideo && "hover:bg-muted/60"
      )}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {isVideo ? (
        <button
          type="button"
          onClick={togglePlay}
          aria-label={isPlaying ? `Pause ${label}` : `Play ${label}`}
          className={cn(
            "group/thumb relative shrink-0 overflow-hidden rounded-lg text-left transition-all duration-300 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            isEnlarged ? "h-16 w-28 bg-black shadow-sm ring-1 ring-border/80" : "h-12 w-12 bg-black/10"
          )}
        >
          <video
            ref={videoRef}
            src={asset.url}
            aria-label={label}
            muted={isMuted}
            playsInline
            loop
            preload="metadata"
            onLoadedMetadata={(e) => {
              try {
                e.currentTarget.currentTime = 0.05;
              } catch {}
            }}
            onEnded={() => {
              setIsPlaying(false);
              setIsLocked(false);
            }}
            className="h-full w-full object-cover transition-all duration-300"
          />
          <div
            className={cn(
              "pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30 transition-opacity",
              isPlaying
                ? "opacity-0 group-hover/thumb:opacity-100 group-hover/card:opacity-100"
                : "opacity-100"
            )}
          >
            <div className="flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white shadow-xs backdrop-blur-xs">
              {isPlaying ? (
                <Pause className="h-2.5 w-2.5 fill-current" />
              ) : (
                <Play className="h-2.5 w-2.5 fill-current ml-0.5" />
              )}
            </div>
          </div>
        </button>
      ) : (
        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-black/10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={asset.url}
            alt={label}
            className="h-full w-full object-cover"
          />
        </div>
      )}

      <div className="flex flex-col text-left">
        <span className="text-xs font-medium text-foreground">{label}</span>
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          {isVideo ? (
            <>
              <button
                type="button"
                onClick={togglePlay}
                className="hover:text-foreground text-left transition-colors"
              >
                {isPlaying ? "Playing preview" : "Click to play"}
              </button>
              {isPlaying && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!videoRef.current) return;
                    const next = !isMuted;
                    videoRef.current.muted = next;
                    setIsMuted(next);
                  }}
                  className="inline-flex items-center rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  title={isMuted ? "Unmute" : "Mute"}
                  aria-label={isMuted ? "Unmute audio" : "Mute audio"}
                >
                  {isMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
              )}
            </>
          ) : (
            <span>Attached asset</span>
          )}
        </div>
      </div>
    </div>
  );
}
