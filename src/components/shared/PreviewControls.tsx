"use client";

/**
 * The action button and the ask-first Delete of the legacy (flag-off) preview panels: ImagePreviewDialog,
 * VideoPreviewDialog's `live` branch and ExtendVideoAction's light tone. They were exported from
 * `shared/PreviewDialogShell.tsx` until Oct 2026; the shell itself is gone (design system Phase 3,
 * Dialog step two: `creation/recipe-dialog.tsx` › RecipeDialogFrame is the one fullscreen preview). The
 * New Direction panels have their own actions in `creation/preview-dialog.tsx`. These go with the
 * legacy branches in Phase 6 (ENG-1716).
 */

import { useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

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
      className="min-h-11 min-w-0 w-full whitespace-normal rounded-control px-4 text-center leading-tight"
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
          className="mb-5 rounded-control border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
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
              className="min-h-11 rounded-control"
              aria-label="Cancel delete"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void deleteMedia()}
              className="min-h-11 rounded-control"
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
          className="min-h-11 w-full justify-center rounded-control px-3 text-destructive hover:bg-destructive/5 hover:text-destructive"
          aria-label={`Delete ${noun}`}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete
        </Button>
      )}
    </div>
  );
}
