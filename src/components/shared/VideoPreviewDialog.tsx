"use client";

import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Copy,
  Download,
  Heart,
  Pencil,
  RotateCcw,
  Send,
  Sparkles,
  Video,
  WandSparkles,
  X,
} from "lucide-react";
import {
  copyToClipboard,
  downloadFile,
  formatElapsed,
} from "@/components/ai-videos/utils";
import { ExtendVideoAction } from "@/components/shared/ExtendVideoAction";
import { GenerationStatePanel } from "@/components/shared/GenerationStatePanel";
import {
  PreviewActionButton,
  PreviewDeleteControl,
} from "@/components/shared/PreviewControls";
import { RecipeDialogFrame, type RecipeDialogFrameProps } from "@/components/creation/recipe-dialog";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ProviderMark } from "@/components/shared/ProviderMark";
import { PreviewDialog } from "@/components/creation/preview-dialog";
import { RecipePrompt, RecipeSettings } from "@/components/creation/recipe-panel";
import { videoModelDisplay } from "@/lib/ai/ai-video-models";
import { calculateSeedance25ReservationCredits } from "@/lib/ai/seedance-2-5-pricing";
import { formatUsageDollars } from "@/lib/usage/prices";
import { UsageCostHint } from "@/components/usage/UsageCostHint";
import { UpscaleVideoPanel, videoUpscaleUiEnabled } from "@/components/video-upscale/UpscaleVideoPanel";
import { referenceVideoHoldSeconds, referenceVideoSeconds, seedanceChargedSeconds, seedanceDraftPromoteOpen } from "@/lib/ai/seedance-draft";
import { seedanceEditNote, seedanceSoundNote } from "@/lib/ai/seedance-charge-note";
import { videoLengthLabel } from "@/lib/ai/video-length";
import { categorizeVideoError } from "@/lib/ai/video-error-categories";
import type { MediaLibraryItem } from "@/lib/media-library/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { parseSupabaseVideoUrl } from "@/lib/storage/parseSupabaseVideoUrl";
import { canOpenShowcaseReview, canReviewShowcase } from "@/lib/dashboard/showcase-reviewers";
import { promoteToShowcaseAction } from "@/app/dashboard/showcase-review/actions";
import { CreatorVideoPostDialog } from "@/components/shared/CreatorVideoPostDialog";
import { isCreatorSocialPostingEnabled } from "@/lib/social/creator-video-contract";
import { PlainButton } from "@/components/ui/plain-button";

export type VideoPreviewItem = Omit<MediaLibraryItem, "type"> & {
  type: "video";
};

export type VideoPreviewDialogProps = {
  open: boolean;
  item: VideoPreviewItem;
  onOpenChange: (open: boolean) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onUpdate: (
    item: VideoPreviewItem,
    update: { title?: string; isFavorite?: boolean },
  ) => Promise<void>;
  onDelete: (item: VideoPreviewItem) => Promise<void>;
  onCancel: (item: VideoPreviewItem) => Promise<void>;
  onPrefill: (item: VideoPreviewItem) => void | Promise<void>;
  /** New Direction: opens the studio with this video's saved settings (ENG-1309). Omit where it can't be recreated. */
  onRecreate?: (item: VideoPreviewItem) => void;
  onPromoted?: (videoId: string) => void | Promise<void>;
  /** Opens another video in this preview, e.g. the 1080p just started (ENG-1453). Omit where it can't. */
  onOpenVideo?: (videoId: string) => void;
  onCloseAutoFocus?: RecipeDialogFrameProps["onCloseAutoFocus"];
  canShowcase?: boolean;
  onPromoteToShowcase?: (item: VideoPreviewItem) => Promise<void>;
  /** New Direction: the prompt sits in the shared recipe box (copy in its corner) and settings read as chips (ENG-1064). */
  appearance?: "live" | "new-direction";
  /** Restore an explicitly requested OAuth draft; this never submits a post. */
  initialPostOpen?: boolean;
};

type ReferenceKind = "image" | "video" | "audio";

type VideoReference = {
  kind: ReferenceKind;
  label: string;
  url: string;
};

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function referenceKind(value: unknown): ReferenceKind {
  return value === "video" || value === "audio" ? value : "image";
}

function optionText(
  options: Record<string, unknown> | null | undefined,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = nonEmptyString(options?.[key]);
    if (value) return value;
  }
  return null;
}

function videoReferences(
  options: Record<string, unknown> | null | undefined,
): VideoReference[] {
  if (!options) return [];

  const references: VideoReference[] = [];
  const urls = new Set<string>();
  const add = (kind: ReferenceKind, label: string, value: unknown) => {
    const url = nonEmptyString(value);
    if (!url || urls.has(url)) return;
    urls.add(url);
    references.push({ kind, label, url });
  };

  add("image", "First frame", options.firstFrameUrl);
  add("image", "Last frame", options.lastFrameUrl);
  add("image", "Input image", options.imgUrl ?? options.img_url);

  // Uploaded / source video (e.g. Genjutsu motion transfer, Kling motion, etc.)
  add(
    "video",
    "Uploaded video",
    options.videoUrl ??
      options.sourceVideoUrl ??
      options.inputVideoUrl ??
      options.source_video_url ??
      options.input_video_url,
  );

  // Uploaded images (e.g. Genjutsu face/character images, multiple reference images)
  const imageUrls = options.imageUrls;
  if (Array.isArray(imageUrls)) {
    imageUrls.forEach((url, index) => {
      add(
        "image",
        imageUrls.length === 1
          ? "Uploaded image"
          : `Uploaded image ${index + 1}`,
        url,
      );
    });
  }
  add(
    "image",
    "Uploaded image",
    options.imageUrl ?? options.inputImageUrl ?? options.referenceImageUrl,
  );

  if (Array.isArray(options.media)) {
    options.media.forEach((value, index) => {
      if (!value || typeof value !== "object") return;
      const media = value as Record<string, unknown>;
      add(
        referenceKind(media.type),
        nonEmptyString(media.name) ?? `Reference ${index + 1}`,
        media.url,
      );
    });
  }

  if (Array.isArray(options.referenceImageUrls)) {
    options.referenceImageUrls.forEach((url, index) => {
      add("image", `Style reference ${index + 1}`, url);
    });
  }

  if (Array.isArray(options.referenceUrls)) {
    options.referenceUrls.forEach((url, index) => {
      add("image", `Gemini reference ${index + 1}`, url);
    });
  }

  add("video", "Edit video", options.editVideoUrl);
  add("audio", "Custom audio", options.audioUrl);

  add("video", "Motion reference", options.motionVideoUrl);
  add("image", "Appearance reference", options.motionImageUrl);

  if (Array.isArray(options.references)) {
    let referenceNumber = 0;
    options.references.forEach((value) => {
      if (!value || typeof value !== "object") return;
      const reference = value as Record<string, unknown>;
      const kind = referenceKind(reference.type);
      const role = nonEmptyString(reference.role);
      const fileName = nonEmptyString(reference.fileName);
      const isFrame = role === "first_frame" || role === "last_frame";
      if (!isFrame) referenceNumber += 1;
      const fallbackLabel = isFrame
        ? role === "first_frame"
          ? "First frame"
          : "Last frame"
        : `${kind === "image" ? "Image" : kind === "video" ? "Video" : "Audio"} reference ${referenceNumber}`;
      const label = isFrame
        ? fallbackLabel
        : fileName
          ? `${referenceNumber} · ${fileName}`
          : fallbackLabel;
      const preview = nonEmptyString(reference.previewUrl);
      const stored = nonEmptyString(reference.url);
      const display = preview ?? (stored && !stored.startsWith("asset://") ? stored : null);
      if (!display) {
        if (stored) references.push({ kind, label, url: "" });
        return;
      }
      add(kind, label, display);
    });
  }

  return references;
}

function durationLabel(item: VideoPreviewItem): string | null {
  return videoLengthLabel({ duration_sec: item.durationSeconds, options: item.videoOptions });
}

function displayDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function displayStatus(value: string): string {
  const words = value.replace(/[-_]+/g, " ").trim();
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : "Unknown";
}

function callbackMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

function ReferencePreview({ reference, tone = "light" }: { reference: VideoReference; tone?: "light" | "stage" }) {
  const stage = tone === "stage";
  const [unavailable, setUnavailable] = useState(false);
  const [displayUrl, setDisplayUrl] = useState(reference.url);

  useEffect(() => {
    setUnavailable(false);
    setDisplayUrl(reference.url);

    if (
      reference.url &&
      reference.url.includes("/ai_videos/") &&
      !reference.url.includes("token=")
    ) {
      const { bucket, path } = parseSupabaseVideoUrl(reference.url);
      if (bucket && path && path !== reference.url) {
        try {
          const supabase = createClient();
          void supabase.storage
            .from(bucket)
            .createSignedUrl(path, 3600)
            .then(({ data }) => {
              if (data?.signedUrl) setDisplayUrl(data.signedUrl);
            })
            .catch(() => {});
        } catch {}
      }
    }
  }, [reference.url]);

  const fallback = (
    <span
      role="img"
      aria-label={reference.label}
      className={stage ? "flex h-14 w-14 items-center justify-center rounded-control bg-stage-foreground/[0.06] text-stage-muted" : "flex h-14 w-14 items-center justify-center rounded-control border border-border bg-muted text-muted-foreground"}
    >
      {reference.kind === "audio" ? (
        <AudioLines className="h-5 w-5" aria-hidden="true" />
      ) : (
        <Video className="h-5 w-5" aria-hidden="true" />
      )}
    </span>
  );

  if (!displayUrl) {
    return (
      <div className="flex w-16 flex-col items-center gap-1 text-center">
        {fallback}
        <span className={stage ? "type-caption line-clamp-2 leading-tight text-stage-muted" : "line-clamp-2 type-micro leading-tight text-muted-foreground"}>
          {reference.label}
        </span>
      </div>
    );
  }

  return (
    <a
      href={displayUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="flex w-16 flex-col items-center gap-1 text-center"
    >
      {reference.kind === "image" && !unavailable ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={displayUrl}
          alt={reference.label}
          loading="lazy"
          decoding="async"
          onError={() => setUnavailable(true)}
          className={stage ? "h-14 w-14 rounded-control object-cover" : "h-14 w-14 rounded-control border border-border object-cover"}
        />
      ) : reference.kind === "video" && !unavailable ? (
        <video
          src={displayUrl}
          aria-label={reference.label}
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            try {
              e.currentTarget.currentTime = 0.05;
            } catch {}
          }}
          onError={() => setUnavailable(true)}
          className={stage ? "h-14 w-14 rounded-control object-cover" : "h-14 w-14 rounded-control border border-border object-cover"}
        />
      ) : (
        fallback
      )}
      <span className={stage ? "type-caption line-clamp-2 leading-tight text-stage-muted" : "line-clamp-2 type-micro leading-tight text-muted-foreground"}>
        {reference.label}
      </span>
    </a>
  );
}

export function VideoPreviewDialog({
  open,
  item,
  onOpenChange,
  onPrevious,
  onNext,
  onUpdate,
  onDelete,
  onCancel,
  onPrefill,
  onRecreate,
  onPromoted,
  onOpenVideo,
  onCloseAutoFocus,
  canShowcase: canShowcaseProp,
  onPromoteToShowcase,
  appearance = "live",
  initialPostOpen = false,
}: VideoPreviewDialogProps) {
  const newDirection = appearance === "new-direction";
  const socialEligible = item.socialEligible === true && isCreatorSocialPostingEnabled();
  const [postOpen, setPostOpen] = useState(initialPostOpen);
  const postItemKey = useRef(item.key);
  useEffect(() => {
    if (postItemKey.current !== item.key) {
      postItemKey.current = item.key;
      setPostOpen(initialPostOpen);
    } else if (initialPostOpen) {
      setPostOpen(true);
    }
  }, [item.key, initialPostOpen]);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [favorite, setFavorite] = useState(item.isFavorite);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [prefilling, setPrefilling] = useState(false);
  const [promoting, setPromoting] = useState(false);
  // ENG-1453 — the 1080p started from this preview, so the person sees it began and can open it.
  const [started1080, setStarted1080] = useState<{ sourceId: string; finalId: string; ready: boolean; message: string } | null>(null);
  const [elapsed, setElapsed] = useState("");
  const [canShowcaseUser, setCanShowcaseUser] = useState(Boolean(canShowcaseProp));
  const [showcaseState, setShowcaseState] = useState<"idle" | "promoting" | "success">("idle");
  const [showcaseMessage, setShowcaseMessage] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingTitleRef = useRef(false);
  const skipBlurRef = useRef(false);
  const prefillingRef = useRef(false);

  useEffect(() => {
    if (canShowcaseProp != null) {
      setCanShowcaseUser(canShowcaseProp);
      return;
    }
    try { // rpc-trycatch-ok: an is_staff error leaves isStaff null, which reads as not staff; the try guards createClient()
      const supabase = createClient();
      void supabase.auth.getUser().then(async ({ data }) => {
        const email = data?.user?.email
        if (email && canReviewShowcase(email)) {
          setCanShowcaseUser(true)
          return
        }
        if (!data?.user) return
        const { data: isStaff } = await supabase.rpc('is_staff', { uid: data.user.id })
        if (canOpenShowcaseReview({ email, isStaff: isStaff === true })) {
          setCanShowcaseUser(true)
        }
      }).catch(() => {});
    } catch {}
  }, [canShowcaseProp]);

  useEffect(() => {
    setEditing(false);
    setTitle(item.title);
    setTitleError(null);
    setFavorite(item.isFavorite);
    setActionError(null);
    setCopied(false);
    setCancelling(false);
    setPrefilling(false);
    setPromoting(false);
    setShowcaseState("idle");
    setShowcaseMessage(null);
    prefillingRef.current = false;
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, [item.isFavorite, item.key, item.title]);

  const processing = ["pending", "processing", "downloading"].includes(
    item.status,
  );
  const failed = item.status === "failed";
  const cancelled = item.status === "cancelled";
  const completed = item.status === "completed" || item.status === "ready";

  useEffect(() => {
    if (!processing) {
      setElapsed("");
      return;
    }
    const update = () => setElapsed(formatElapsed(item.createdAt));
    update();
    const interval = setInterval(update, 1_000);
    return () => clearInterval(interval);
  }, [item.createdAt, processing]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const cancelEditing = () => {
    skipBlurRef.current = true;
    setEditing(false);
    setTitle(item.title);
    setTitleError(null);
  };

  const saveTitle = async () => {
    if (skipBlurRef.current) {
      skipBlurRef.current = false;
      return;
    }
    if (savingTitleRef.current) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setTitleError("A title is required.");
      return;
    }
    if (trimmed.length > 120) {
      setTitleError("Titles can be up to 120 characters.");
      return;
    }
    if (trimmed === item.title) {
      setEditing(false);
      return;
    }

    savingTitleRef.current = true;
    setActionError(null);
    try {
      await onUpdate(item, { title: trimmed });
      setTitle(trimmed);
      setTitleError(null);
      setEditing(false);
    } catch (reason) {
      setTitle(item.title);
      setActionError(callbackMessage(reason, "Could not save title."));
    } finally {
      savingTitleRef.current = false;
    }
  };

  const toggleFavorite = async () => {
    const previous = favorite;
    const next = !previous;
    setFavorite(next);
    setActionError(null);
    try {
      await onUpdate(item, { isFavorite: next });
    } catch (reason) {
      setFavorite(previous);
      setActionError(callbackMessage(reason, "Could not save favourite."));
    }
  };

  const copyPrompt = async () => {
    setActionError(null);
    try {
      await copyToClipboard(item.prompt ?? "");
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2_000);
    } catch (reason) {
      setActionError(callbackMessage(reason, "Could not copy prompt."));
    }
  };

  const cancelGeneration = async () => {
    if (cancelling) return;
    setCancelling(true);
    setActionError(null);
    try {
      await onCancel(item);
    } catch (reason) {
      setActionError(
        callbackMessage(reason, "Could not cancel this generation."),
      );
    } finally {
      setCancelling(false);
    }
  };

  const handlePrefill = async () => {
    if (prefillingRef.current) return;
    prefillingRef.current = true;
    setPrefilling(true);
    setActionError(null);
    try {
      await onPrefill(item);
    } catch (reason) {
      setActionError(
        callbackMessage(reason, "Could not prepare this video."),
      );
    } finally {
      prefillingRef.current = false;
      setPrefilling(false);
    }
  };

  const promoteCredits = (() => {
    const options = item.videoOptions ?? {}
    const duration = seedanceChargedSeconds(item.durationSeconds, options)
    const tier = referenceVideoSeconds(options) > 0 ? 'with-reference-video' : 'without-reference-video'
    return calculateSeedance25ReservationCredits(duration, tier, referenceVideoHoldSeconds(options), '1080p')
  })()
  const canPromote = item.model === 'seedance-2-5'
    && item.seedanceDraftRole === 'preview'
    && item.status === 'completed'
    && Boolean(item.mediaUrl)
    && seedanceDraftPromoteOpen(item.createdAt)

  // ENG-1250 — any finished AI video of the caller's (the server checks ownership and length).
  const canUpscale = videoUpscaleUiEnabled()
    && item.type === "video"
    && item.status === "completed"
    && Boolean(item.mediaUrl)

  const promote = async () => {
    if (promoting) return
    setPromoting(true)
    setActionError(null)
    try {
      const res = await fetch(`/api/v1/ai-videos/${item.id}/promote`, { method: 'POST' })
      const body = await res.json().catch(() => ({})) as { error?: string; id?: string; already?: boolean; status?: string }
      if (!res.ok) {
        setActionError(body.error || 'Could not start the 1080p video.')
        return
      }
      if (typeof body.id === 'string') {
        setStarted1080({
          sourceId: item.id,
          finalId: body.id,
          ready: body.already === true && body.status === 'completed',
          message: !body.already
            ? 'Making your 1080p. It will be in your Library in about a minute.'
            : body.status === 'completed'
              ? 'This take already has a 1080p.'
              : 'This take is already being made at 1080p.',
        })
        await onPromoted?.(body.id)
      }
    } catch {
      setActionError('Could not start the 1080p video.')
    } finally {
      setPromoting(false)
    }
  }

  const shown1080 = started1080?.sourceId === item.id ? started1080 : null
  const promoteLabel = promoting
    ? "Starting 1080p…"
    : shown1080
      ? shown1080.ready ? "1080p ready" : "1080p started"
      : `Make this 1080p · ${formatUsageDollars(promoteCredits)}`
  const started1080Notice = (tone: "live" | "stage") => shown1080 ? (
    <div role="status" className="mt-1 text-center">
      <p className={cn("text-xs font-medium", tone === "stage" ? "type-caption text-stage-foreground" : "text-primary")}>
        {shown1080.message}
      </p>
      {onOpenVideo && (tone === "stage" ? (
        <Button type="button" kind="link" className="mt-1" onClick={() => onOpenVideo(shown1080.finalId)}>
          Open the 1080p
        </Button>
      ) : (
        <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => onOpenVideo(shown1080.finalId)}>
          Open the 1080p
        </Button>
      ))}
    </div>
  ) : null

  const promoteToShowcase = async () => {
    if (showcaseState === "promoting") return;
    setShowcaseState("promoting");
    setShowcaseMessage(null);
    setActionError(null);
    try {
      if (onPromoteToShowcase) {
        await onPromoteToShowcase(item);
      } else {
        const formData = new FormData();
        formData.set("generationId", item.id);
        formData.set("modelKey", item.model || "");
        formData.set("title", item.title || "");
        formData.set("prompt", item.prompt || "");
        if (item.durationSeconds) formData.set("duration", String(item.durationSeconds));
        const opts = (item.videoOptions || {}) as Record<string, unknown>;
        const ratio =
          typeof opts.ratio === "string"
            ? opts.ratio
            : typeof opts.aspect_ratio === "string"
              ? opts.aspect_ratio
              : null;
        if (ratio) formData.set("aspectRatio", ratio);

        const result = await promoteToShowcaseAction(formData);
        if (!result.ok) throw new Error(result.error);
      }
      setShowcaseState("success");
      setShowcaseMessage("Added to showcase! Logo branded and published.");
    } catch (reason) {
      setShowcaseState("idle");
      setActionError(
        callbackMessage(reason, "Could not put video into showcase."),
      );
    }
  };

  const deleteVideo = async () => {
    setActionError(null);
    await onDelete(item);
    onOpenChange(false);
  };

  const model = item.model ? videoModelDisplay(item.model) : null;
  const modelLabel = model?.label ?? item.model;
  const modelProvider =
    model && "provider" in model ? model.provider : item.provider;
  const resolution = optionText(item.videoOptions, [
    "resolution",
    "outputResolution",
  ]);
  const ratio = optionText(item.videoOptions, [
    "ratio",
    "aspectRatio",
    "aspect_ratio",
  ]);
  const duration = durationLabel(item);
  const editNote = seedanceEditNote(item.videoOptions);
  const soundNote = seedanceSoundNote(item.videoOptions);
  const references = videoReferences(item.videoOptions);
  const categorizedError = failed
    ? categorizeVideoError(item.errorMessage)
    : null;

  const titleContent = editing ? (
    <div>
      <DialogTitle className="sr-only !font-sans">
        {title}
      </DialogTitle>
      <label className="sr-only" htmlFor="video-preview-title">
        Creation title
      </label>
      <input
        id="video-preview-title"
        aria-label="Creation title"
        value={title}
        autoFocus
        onChange={(event) => {
          setTitle(event.target.value);
          setTitleError(null);
        }}
        onBlur={() => void saveTitle()}
        onKeyDown={(event) => {
          if (event.key === "Enter") void saveTitle();
          if (event.key === "Escape") {
            event.stopPropagation();
            cancelEditing();
          }
        }}
        className="min-h-11 w-full rounded-control border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {titleError && (
        <p className="mt-2 text-sm text-destructive">{titleError}</p>
      )}
    </div>
  ) : (
    <div className="flex min-w-0 items-center gap-1">
      <DialogTitle className="min-w-0 truncate !font-sans text-2xl font-semibold tracking-[-0.02em]">
        {title}
      </DialogTitle>
      <PlainButton
        type="button"
        aria-label="Rename creation"
        onClick={() => {
          skipBlurRef.current = false;
          setEditing(true);
        }}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Pencil className="h-4 w-4" aria-hidden="true" />
      </PlainButton>
    </div>
  );

  const media = (
    <div
      data-testid="video-preview-media"
      className="relative flex aspect-video max-h-full w-full max-w-5xl items-center justify-center overflow-hidden rounded-card bg-black"
    >
      {completed && item.mediaUrl ? (
        <video
          src={item.mediaUrl}
          poster={item.posterUrl ?? undefined}
          aria-label={`Play ${title}`}
          controls
          autoPlay
          playsInline
          preload="auto"
          className="h-full w-full object-contain"
        />
      ) : (
        <div className="flex h-full w-full items-stretch [&>[role]]:flex-1">
          <GenerationStatePanel
            status={item.status}
            errorMessage={
              categorizedError
                ? `${categorizedError.label}. ${categorizedError.suggestion}`
                : undefined
            }
          />
        </div>
      )}
      {processing && (item.queuePosition != null || elapsed) && (
        <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-wrap justify-center gap-x-3 gap-y-1 rounded-full bg-card/90 px-4 py-2 text-xs text-muted-foreground shadow-sm backdrop-blur-sm">
          {item.queuePosition != null && item.status === "pending" && (
            <span>Position {item.queuePosition} in queue</span>
          )}
          {elapsed && <span>Elapsed {elapsed}</span>}
        </div>
      )}
    </div>
  );

  const copyAction = {
    label: copied ? "Copied" : "Copy prompt",
    icon: Copy,
    onSelect: () => void copyPrompt(),
  };

  const actions = (
    <div
      data-testid="video-preview-actions"
      className="mt-6 border-t border-border/70 pt-5"
    >
      {completed && item.mediaUrl && (
        <>
        {socialEligible && <PreviewActionButton action={{ label: "Post", icon: Send, onSelect: () => setPostOpen(true) }} variant="default" />}
        <PreviewActionButton
          action={{
            label: "Download",
            icon: Download,
            onSelect: () =>
              void downloadFile(
                item.mediaUrl!,
                `ai-video-${item.id.slice(0, 8)}.mp4`,
              ),
          }}
          variant={socialEligible ? "outline" : "default"}
        />
        </>
      )}
      {canShowcaseUser && completed && item.mediaUrl && (
        <div className="mt-2">
          <PreviewActionButton
            action={{
              label:
                showcaseState === "promoting"
                  ? "Branding & adding to showcase…"
                  : showcaseState === "success"
                    ? "In Showcase ✓"
                    : "Put into Showcase",
              icon: Sparkles,
              onSelect: () => void promoteToShowcase(),
              disabled:
                showcaseState === "promoting" || showcaseState === "success",
            }}
            variant={showcaseState === "success" ? "outline" : "default"}
          />
          {showcaseMessage && (
            <p className="mt-1 text-center text-xs font-medium text-primary">
              {showcaseMessage}
            </p>
          )}
        </div>
      )}
      {canPromote && (
        <div className={cn(item.mediaUrl && "mt-2")}>
          <PreviewActionButton
            action={{
              label: promoteLabel,
              icon: WandSparkles,
              onSelect: () => void promote(),
              disabled: promoting || Boolean(shown1080),
            }}
            variant="default"
          />
          {started1080Notice("live")}
          <p className="mt-1 text-center type-micro text-muted-foreground">
            Same take, higher quality. The preview stays.
          </p>
          <UsageCostHint cents={promoteCredits} className="mt-1 text-center" />
        </div>
      )}
      {canUpscale && (
        <UpscaleVideoPanel
          source={{ generationId: item.id }}
          onFinished={onPromoted}
          className={cn((item.mediaUrl || canPromote) && "mt-2")}
        />
      )}
      {completed && (
        <div className={cn((item.mediaUrl || canPromote) && "mt-2")}>
          <PreviewActionButton
            action={{
              label: "Refine video",
              icon: WandSparkles,
              onSelect: () => void handlePrefill(),
              disabled: prefilling,
            }}
            variant="outline"
          />
        </div>
      )}
      {(failed || cancelled) && (
        <PreviewActionButton
          action={{
            label: failed ? "Try again" : "Create again",
            icon: RotateCcw,
            onSelect: () => void handlePrefill(),
            disabled: prefilling,
          }}
          variant="default"
        />
      )}
      <ExtendVideoAction key={item.id} item={item} onStarted={onPromoted} />
      {!newDirection && (
        <div className={cn(!processing && "mt-2")}>
          <PreviewActionButton action={copyAction} variant="outline" />
        </div>
      )}
      {processing && (
        <div className="mt-2">
          <PreviewActionButton
            action={{
              label: "Cancel generation",
              icon: X,
              onSelect: () => void cancelGeneration(),
              disabled: cancelling,
            }}
            variant="outline"
          />
        </div>
      )}
      {!processing && (
        <PreviewDeleteControl
          identityKey={item.key}
          noun="video"
          onDelete={deleteVideo}
          onErrorChange={setActionError}
        />
      )}
    </div>
  );

  const details = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {titleContent}
          <p className="mt-1 text-sm text-muted-foreground">
            {displayDate(item.createdAt)} · {displayStatus(item.status)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <PlainButton
            type="button"
            aria-label={`Favourite ${title}`}
            aria-pressed={favorite}
            onClick={() => void toggleFavorite()}
            className={cn(
              "inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              favorite && "text-primary",
            )}
          >
            <Heart
              className={cn("h-5 w-5", favorite && "fill-current")}
              aria-hidden="true"
            />
          </PlainButton>
        </div>
      </div>

      {newDirection ? (
        <div className="mt-6 flex flex-col gap-5">
          {item.prompt && <RecipePrompt prompt={item.prompt} tone="light" />}
          {item.negativePrompt && <RecipePrompt prompt={item.negativePrompt} label="Negative prompt" tone="light" />}
          <RecipeSettings
            tone="light"
            settings={[
              ...(modelLabel ? [{ label: "Model", value: modelLabel }] : []),
              ...(duration ? [{ label: "Duration", value: duration }] : []),
              ...(ratio ? [{ label: "Aspect ratio", value: ratio }] : []),
              ...(resolution ? [{ label: "Resolution", value: resolution }] : []),
              ...(editNote ? [{ label: "Length", value: editNote }] : []),
              ...(soundNote ? [{ label: "Sound", value: soundNote }] : []),
            ]}
          />
        </div>
      ) : (
        <>
        <section className="mt-6">
          <h2 className="!font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Prompt
          </h2>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">
            {item.prompt ?? "No prompt available."}
          </p>
        </section>

        {item.negativePrompt && (
          <section className="mt-5">
            <h2 className="!font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Negative prompt
            </h2>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">
              {item.negativePrompt}
            </p>
          </section>
        )}

        {(modelLabel || resolution || ratio || duration) && (
          <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 border-t border-border/70 pt-5 text-xs">
            {modelLabel && (
              <div>
                <dt className="text-muted-foreground">Model</dt>
                <dd className="mt-2 flex items-center gap-2 font-medium text-foreground">
                  {modelProvider && (
                    <ProviderMark
                      provider={modelProvider}
                      className="rounded-control"
                    />
                  )}
                  <span>{modelLabel}</span>
                </dd>
              </div>
            )}
            {resolution && (
              <div>
                <dt className="text-muted-foreground">Resolution</dt>
                <dd className="mt-1 font-medium text-foreground">{resolution}</dd>
              </div>
            )}
            {ratio && (
              <div>
                <dt className="text-muted-foreground">Aspect ratio</dt>
                <dd className="mt-1 font-medium text-foreground">{ratio}</dd>
              </div>
            )}
            {duration && (
              <div>
                <dt className="text-muted-foreground">Duration</dt>
                <dd className="mt-1 font-medium text-foreground">{duration}</dd>
              </div>
            )}
            {item.usageChargeLine && (
              <div className="col-span-2">
                <dt className="text-muted-foreground">Usage</dt>
                <dd className="mt-1 font-medium text-foreground">{item.usageChargeLine}</dd>
              </div>
            )}
            {editNote && (
              <div className="col-span-2">
                <dt className="text-muted-foreground">Length</dt>
                <dd className="mt-1 font-medium text-foreground">{editNote}</dd>
              </div>
            )}
            {soundNote && (
              <div className="col-span-2">
                <dt className="text-muted-foreground">Sound</dt>
                <dd className="mt-1 font-medium text-foreground">{soundNote}</dd>
              </div>
            )}
          </dl>
        )}
        </>
      )}

      {references.length > 0 && (
        <section className="mt-5 border-t border-border/70 pt-5">
          <h2 className="!font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            References
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {references.map((reference) => (
              <ReferencePreview key={reference.url} reference={reference} />
            ))}
          </div>
        </section>
      )}

      {actionError && (
        <p
          role="alert"
          className="mt-5 rounded-control border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {actionError}
        </p>
      )}

      {actions}
    </>
  );

  if (postOpen && socialEligible && completed && item.mediaUrl) {
    return <CreatorVideoPostDialog open={open} item={item} onCloseAutoFocus={onCloseAutoFocus} onOpenChange={(next) => { if (!next) setPostOpen(false); onOpenChange(next) }} />;
  }

  if (newDirection) {
    // ENG-1046: the dark recipe frame (creation/preview-dialog), same as Image and Audio previews.
    const ndSettings = [
      ...(modelLabel ? [{ label: "Model", value: modelLabel }] : []),
      ...(duration ? [{ label: "Duration", value: duration }] : []),
      ...(ratio ? [{ label: "Aspect ratio", value: ratio }] : []),
      ...(resolution ? [{ label: "Resolution", value: resolution }] : []),
      ...(item.usageChargeLine ? [{ label: "Usage", value: item.usageChargeLine }] : []),
    ];
    const ndMedia =
      completed && item.mediaUrl ? (
        <video
          key={item.key}
          src={item.mediaUrl}
          poster={item.posterUrl ?? undefined}
          aria-label={`Play ${title}`}
          controls
          autoPlay
          playsInline
          preload="auto"
          className="max-h-full max-w-full rounded-card bg-black object-contain"
        />
      ) : (
        <div className="relative flex aspect-video w-full max-w-4xl items-stretch overflow-hidden rounded-card bg-stage-card [&>[role]]:flex-1">
          <GenerationStatePanel
            tone="stage"
            status={item.status}
            errorMessage={
              categorizedError
                ? `${categorizedError.label}. ${categorizedError.suggestion}`
                : undefined
            }
          />
          {processing && (item.queuePosition != null || elapsed) && (
            <div className="type-caption absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-wrap justify-center gap-x-3 gap-y-1 rounded-pill bg-stage-control px-4 py-2 text-stage-foreground backdrop-blur-sm">
              {item.queuePosition != null && item.status === "pending" && (
                <span>Position {item.queuePosition} in queue</span>
              )}
              {elapsed && <span>Elapsed {elapsed}</span>}
            </div>
          )}
        </div>
      );
    const ndPrimary =
      completed && item.mediaUrl
        ? {
            label: socialEligible ? "Post" : "Download",
            icon: socialEligible ? Send : Download,
            onSelect: () =>
              socialEligible ? setPostOpen(true) : void downloadFile(item.mediaUrl!, `ai-video-${item.id.slice(0, 8)}.mp4`),
          }
        : failed || cancelled
          ? {
              label: failed ? "Try again" : "Create again",
              icon: RotateCcw,
              onSelect: () => void handlePrefill(),
              disabled: prefilling,
            }
          : null;
    const ndSecondary = [
      ...(socialEligible && completed && item.mediaUrl
        ? [{ label: "Download", icon: Download, onSelect: () => void downloadFile(item.mediaUrl!, `ai-video-${item.id.slice(0, 8)}.mp4`) }]
        : []),
      ...(canPromote
        ? [{
            label: promoteLabel,
            icon: WandSparkles,
            onSelect: () => void promote(),
            disabled: promoting || Boolean(shown1080),
          }]
        : []),
      ...(completed
        ? [{ label: "Refine video", icon: WandSparkles, onSelect: () => void handlePrefill(), disabled: prefilling }]
        : []),
      ...(completed && onRecreate
        ? [{ label: "Recreate", icon: Sparkles, onSelect: () => onRecreate(item) }]
        : []),
      // ENG-1350: staff and showcase reviewers can publish from the Library, as in the live layout.
      ...(canShowcaseUser && completed && item.mediaUrl
        ? [{
            label:
              showcaseState === "promoting"
                ? "Branding & adding to showcase…"
                : showcaseState === "success"
                  ? "In Showcase ✓"
                  : "Put into Showcase",
            icon: Sparkles,
            onSelect: () => void promoteToShowcase(),
            disabled: showcaseState === "promoting" || showcaseState === "success",
          }]
        : []),
      ...(processing
        ? [{ label: "Cancel generation", icon: X, onSelect: () => void cancelGeneration(), disabled: cancelling }]
        : []),
    ];
    const ndTitleInput = editing ? (
      <div>
        <label className="sr-only" htmlFor="video-preview-title">
          Creation title
        </label>
        <input
          id="video-preview-title"
          aria-label="Creation title"
          value={title}
          autoFocus
          onChange={(event) => {
            setTitle(event.target.value);
            setTitleError(null);
          }}
          onBlur={() => void saveTitle()}
          onKeyDown={(event) => {
            if (event.key === "Enter") void saveTitle();
            if (event.key === "Escape") {
              event.stopPropagation();
              cancelEditing();
            }
          }}
          className="type-body-md h-10 w-full rounded-control bg-stage-foreground/[0.06] px-3 text-stage-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent"
        />
        {titleError && <p className="type-body-sm mt-2 text-stage-destructive">{titleError}</p>}
      </div>
    ) : undefined;

    return (
      <PreviewDialog
        open={open}
        onOpenChange={onOpenChange}
        itemKey={item.key}
        noun="video"
        title={title}
        status={`${displayDate(item.createdAt)} · ${displayStatus(item.status)}`}
        media={ndMedia}
        backdropSrc={item.posterUrl ?? null}
        onPrevious={onPrevious}
        onNext={onNext}
        previousLabel="Previous creation"
        nextLabel="Next creation"
        prompt={item.prompt}
        settings={ndSettings}
        extra={
          editNote || soundNote || item.negativePrompt || references.length > 0 ? (
            <>
              {editNote && (
                <section>
                  <h3 className="type-label-sm mb-2.5 font-semibold text-stage-foreground">Length</h3>
                  <p className="type-body-sm text-stage-foreground">{editNote}</p>
                </section>
              )}
              {soundNote && (
                <section>
                  <h3 className="type-label-sm mb-2.5 font-semibold text-stage-foreground">Sound</h3>
                  <p className="type-body-sm text-stage-foreground">{soundNote}</p>
                </section>
              )}
              {item.negativePrompt && (
                <RecipePrompt prompt={item.negativePrompt} label="Negative prompt" tone="stage" />
              )}
              {references.length > 0 && (
                <section>
                  <h3 className="type-label-sm mb-2.5 font-semibold text-stage-foreground">References</h3>
                  <div className="flex flex-wrap gap-2">
                    {references.map((reference) => (
                      <ReferencePreview key={reference.url} reference={reference} tone="stage" />
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : null
        }
        primaryAction={ndPrimary}
        secondaryActions={ndSecondary}
        details={
          <>
            {canUpscale && (
              <UpscaleVideoPanel
                source={{ generationId: item.id }}
                onFinished={onPromoted}
              />
            )}
            {canPromote && (
              <div className="-mt-3 text-center">
                {started1080Notice("stage")}
                <p className="type-caption text-stage-muted">
                  Same take, higher quality. The preview stays.
                </p>
                <UsageCostHint cents={promoteCredits} className="mt-1 text-stage-muted" />
              </div>
            )}
            <ExtendVideoAction key={item.id} item={item} onStarted={onPromoted} tone="stage" />
            {showcaseMessage && (
              <p role="status" className="type-caption text-center font-medium text-stage-foreground">
                {showcaseMessage}
              </p>
            )}
          </>
        }
        error={actionError}
        favourite={favorite}
        onFavouriteChange={() => void toggleFavorite()}
        onRename={() => {
          skipBlurRef.current = false;
          setEditing(true);
        }}
        titleContent={ndTitleInput}
        onDelete={processing ? undefined : deleteVideo}
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={(event) => {
          if (editing) {
            event.preventDefault();
            cancelEditing();
          }
        }}
      />
    );
  }

  // `live`: the one fullscreen preview frame with a light panel (design system Phase 3, Dialog step two).
  // The frame draws the close cross and the ← → steps.
  return (
    <RecipeDialogFrame
      open={open}
      onOpenChange={onOpenChange}
      media={media}
      backdropSrc={item.posterUrl ?? null}
      mediaLabel="Video viewer"
      onPrevious={onPrevious}
      onNext={onNext}
      previousLabel="Previous creation"
      nextLabel="Next creation"
      onCloseAutoFocus={onCloseAutoFocus}
      onEscapeKeyDown={(event) => {
        if (editing) {
          event.preventDefault();
          cancelEditing();
        }
      }}
      closeLabel="Close video preview"
      panelTone="light"
      panelLabel="Video details"
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-5 font-sans lg:p-6">
        {details}
        <DialogDescription className="sr-only">
          Prompt, settings and actions for this video.
        </DialogDescription>
      </div>
    </RecipeDialogFrame>
  );
}
