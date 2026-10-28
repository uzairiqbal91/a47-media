"use client";

import { useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { LucideIcon } from "lucide-react";
import { Ellipsis } from "lucide-react";
import { RecipeDialogFrame } from "@/components/creation/recipe-dialog";
import { ProviderMark } from "@/components/shared/ProviderMark";
import {
  PreviewActionButton,
  PreviewDeleteControl,
} from "@/components/shared/PreviewControls";
import { DialogDescription } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type ImagePreviewAction = {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
};
export type ImagePreviewData = {
  src?: string | null;
  alt: string;
  title: string;
  prompt?: string | null;
  createdAt: string;
  model?: { label: string; provider: string } | null;
  size?: string | null;
  quality?: string | null;
  references?: string[];
};
export type ImagePreviewDialogProps = {
  open: boolean;
  identityKey: string;
  image: ImagePreviewData;
  onOpenChange: (open: boolean) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  previousLabel?: string;
  nextLabel?: string;
  primaryAction: ImagePreviewAction;
  secondaryActions: ImagePreviewAction[];
  moreActions?: ImagePreviewAction[];
  headerActions?: ReactNode;
  titleContent?: ReactNode;
  mediaFallback?: ReactNode;
  detailsContent?: ReactNode;
  error?: string | null;
  onDelete: () => Promise<void>;
  onCloseAutoFocus?: ComponentPropsWithoutRef<
    typeof DialogPrimitive.Content
  >["onCloseAutoFocus"];
  onEscapeKeyDown?: ComponentPropsWithoutRef<
    typeof DialogPrimitive.Content
  >["onEscapeKeyDown"];
};

export function ImagePreviewDialog({
  open,
  identityKey,
  image,
  onOpenChange,
  onPrevious,
  onNext,
  previousLabel = "Previous creation",
  nextLabel = "Next creation",
  primaryAction,
  secondaryActions,
  moreActions = [],
  headerActions,
  titleContent,
  mediaFallback,
  detailsContent,
  error,
  onDelete,
  onCloseAutoFocus,
  onEscapeKeyDown,
}: ImagePreviewDialogProps) {
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const imageMedia = (
    <div
      data-testid="image-preview-media"
      className="relative flex h-full w-full max-w-4xl items-center justify-center overflow-hidden rounded-[20px]"
    >
      {image.src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image.src}
          alt={image.alt}
          className="max-h-full max-w-full object-contain"
        />
      ) : (
        mediaFallback
      )}
    </div>
  );
  const imageDetails = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {titleContent ? (
            <>
              <DialogPrimitive.Title className="sr-only !font-sans">
                {image.title}
              </DialogPrimitive.Title>
              {titleContent}
            </>
          ) : (
            <DialogPrimitive.Title className="!font-sans text-2xl font-semibold tracking-[-0.02em]">
              {image.title}
            </DialogPrimitive.Title>
          )}
          <div className="mt-1 text-sm text-muted-foreground">
            {new Date(image.createdAt).toLocaleDateString()}
          </div>
        </div>
        {headerActions && (
          <div className="flex shrink-0 items-center gap-1">{headerActions}</div>
        )}
      </div>
      {image.prompt && (
        <section className="mt-6">
          <h2 className="!font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Prompt
          </h2>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">
            {image.prompt}
          </p>
        </section>
      )}
      {(image.model || image.size || image.quality) && (
        <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 border-t border-border/70 pt-5 text-xs">
          {image.model && (
            <div>
              <dt className="text-muted-foreground">Model</dt>
              <dd className="mt-2 flex items-center gap-2 font-medium text-foreground">
                <ProviderMark
                  provider={image.model.provider}
                  className="rounded-[10px]"
                />
                <span>{image.model.label}</span>
              </dd>
            </div>
          )}
          {image.size && (
            <div>
              <dt className="text-muted-foreground">Size</dt>
              <dd className="mt-1 font-medium text-foreground">{image.size}</dd>
            </div>
          )}
          {image.quality && (
            <div>
              <dt className="text-muted-foreground">Quality</dt>
              <dd className="mt-1 font-medium capitalize text-foreground">
                {image.quality}
              </dd>
            </div>
          )}
        </dl>
      )}
      {image.references && image.references.length > 0 && (
        <section className="mt-5 border-t border-border/70 pt-5">
          <h2 className="!font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            References
          </h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {image.references.map((url, index) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={url}
                src={url}
                alt={`Source reference ${index + 1}`}
                className="h-10 w-10 rounded-[12px] border border-border object-cover"
              />
            ))}
          </div>
        </section>
      )}
      {(deleteError ?? error) && (
        <p
          role="alert"
          className="mt-5 rounded-[14px] border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {deleteError ?? error}
        </p>
      )}
      <div className="mt-6 border-t border-border/70 pt-5">
        <PreviewActionButton action={primaryAction} variant="default" />
        <div className="mt-2 flex items-stretch gap-2">
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-2">
            {secondaryActions.map((action) => (
              <PreviewActionButton
                key={action.label}
                action={action}
                variant="outline"
              />
            ))}
          </div>
          {moreActions.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More actions"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Ellipsis className="h-5 w-5" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="theme-creator min-w-44 rounded-[14px]"
              >
                {moreActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <DropdownMenuItem
                      key={action.label}
                      disabled={action.disabled}
                      onSelect={action.onSelect}
                      className="min-h-11 rounded-[10px]"
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {action.label}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {detailsContent}
      <PreviewDeleteControl
        identityKey={identityKey}
        noun="image"
        onDelete={onDelete}
        onErrorChange={setDeleteError}
      />
    </>
  );
  // The one fullscreen preview frame (design system Phase 3, Dialog step two); the panel keeps its light
  // tokens. The frame draws the close cross and the ← → steps.
  return (
    <RecipeDialogFrame
      open={open}
      onOpenChange={onOpenChange}
      media={imageMedia}
      backdropSrc={image.src}
      mediaLabel="Image viewer"
      onPrevious={onPrevious}
      onNext={onNext}
      previousLabel={previousLabel}
      nextLabel={nextLabel}
      onCloseAutoFocus={onCloseAutoFocus}
      onEscapeKeyDown={onEscapeKeyDown}
      closeLabel="Close image preview"
      panelTone="light"
      panelLabel="Image details"
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-5 font-sans lg:p-6">
        {imageDetails}
        <DialogDescription className="sr-only">
          Prompt, settings and actions for this image.
        </DialogDescription>
      </div>
    </RecipeDialogFrame>
  );
}
