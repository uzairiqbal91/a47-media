"use client";

import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { LucideIcon } from "lucide-react";
import { ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export type PreviewDialogShellProps = {
  open: boolean;
  identityKey: string;
  title: string;
  mediaLabel: string;
  detailsLabel: string;
  media: ReactNode;
  details: ReactNode;
  onOpenChange: (open: boolean) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  accessibleTitleOnly?: boolean;
  previousLabel?: string;
  nextLabel?: string;
  onCloseAutoFocus?: ComponentPropsWithoutRef<
    typeof DialogPrimitive.Content
  >["onCloseAutoFocus"];
  onEscapeKeyDown?: ComponentPropsWithoutRef<
    typeof DialogPrimitive.Content
  >["onEscapeKeyDown"];
};

export type PreviewActionButtonProps = {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  variant: "default" | "outline";
};

export type PreviewDeleteControlProps = {
  identityKey: string;
  noun: "image" | "video";
  onDelete: () => Promise<void>;
  onErrorChange?: (error: string | null) => void;
};

export function PreviewActionButton({
  action,
  variant,
}: {
  action: Omit<PreviewActionButtonProps, "variant">;
  variant: PreviewActionButtonProps["variant"];
}) {
  const Icon = action.icon;
  return (
    <Button
      type="button"
      variant={variant}
      disabled={action.disabled}
      onClick={action.onSelect}
      className="min-h-11 min-w-0 w-full whitespace-normal rounded-[14px] px-4 text-center leading-tight"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {action.label}
    </Button>
  );
}

export function PreviewDeleteControl({
  identityKey,
  noun,
  onDelete,
  onErrorChange,
}: PreviewDeleteControlProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletingRef = useRef(false);

  useEffect(() => {
    setConfirmDelete(false);
    setDeleting(false);
    setDeleteError(null);
    onErrorChange?.(null);
    deletingRef.current = false;
  }, [identityKey, onErrorChange]);

  const deleteMedia = async () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    onErrorChange?.(null);
    try {
      await onDelete();
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : `Could not delete ${noun}.`;
      setDeleteError(message);
      onErrorChange?.(message);
      setConfirmDelete(false);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  return (
    <div className="mt-6 border-t border-border/70 pt-4">
      {!onErrorChange && deleteError && (
        <p
          role="alert"
          className="mb-5 rounded-[14px] border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {deleteError}
        </p>
      )}
      {confirmDelete ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium text-destructive">Delete {noun}?</p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={deleting}
              onClick={() => setConfirmDelete(false)}
              className="min-h-11 rounded-[14px]"
              aria-label="Cancel delete"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void deleteMedia()}
              className="min-h-11 rounded-[14px]"
              aria-label="Confirm delete"
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          disabled={deleting}
          onClick={() => setConfirmDelete(true)}
          className="min-h-11 w-full justify-center rounded-[14px] px-3 text-destructive hover:bg-destructive/5 hover:text-destructive"
          aria-label={`Delete ${noun}`}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete
        </Button>
      )}
    </div>
  );
}

export function PreviewDialogShell({
  open,
  title,
  mediaLabel,
  detailsLabel,
  media,
  details,
  onOpenChange,
  onPrevious,
  onNext,
  accessibleTitleOnly = false,
  previousLabel = "Previous",
  nextLabel = "Next",
  onCloseAutoFocus,
  onEscapeKeyDown,
}: PreviewDialogShellProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          "button, a, input, textarea, select, video, audio, [contenteditable='true'], [role='button'], [role='slider'], [role='menuitem'], [tabindex]:not([tabindex='-1'])",
        )
      ) return;
      if (event.key === "ArrowLeft") onPrevious?.();
      if (event.key === "ArrowRight") onNext?.();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onNext, onPrevious, open]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-foreground/30 backdrop-blur-sm" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={onEscapeKeyDown}
          className="theme-creator fixed inset-0 z-50 flex min-h-dvh flex-col overflow-hidden bg-background text-foreground outline-none lg:inset-[3vh] lg:min-h-0 lg:flex-row lg:rounded-[28px] lg:border lg:border-border/70 lg:shadow-[0_24px_80px_rgba(20,20,20,0.18)]"
        >
          {accessibleTitleOnly && (
            <DialogPrimitive.Title className="sr-only">
              {title}
            </DialogPrimitive.Title>
          )}
          <header
            data-testid="preview-dialog-mobile-header"
            className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-border/70 px-3 lg:hidden"
          >
            <p className="min-w-0 truncate text-sm font-semibold">{title}</p>
            <DialogPrimitive.Close
              aria-label={`Close ${mediaLabel.toLowerCase()}`}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </DialogPrimitive.Close>
          </header>

          <main
            role="region"
            aria-label={mediaLabel}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/25 p-4 lg:p-8"
          >
            {media}
            {onPrevious && (
              <button
                type="button"
                aria-label={previousLabel}
                onClick={onPrevious}
                className="absolute left-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            {onNext && (
              <button
                type="button"
                aria-label={nextLabel}
                onClick={onNext}
                className="absolute right-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </main>

          <aside
            aria-label={detailsLabel}
            className="max-h-[48dvh] shrink-0 overflow-y-auto border-t border-border/70 bg-card p-5 font-sans lg:max-h-none lg:w-[23rem] lg:border-l lg:border-t-0 lg:p-6"
          >
            {details}
          </aside>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
