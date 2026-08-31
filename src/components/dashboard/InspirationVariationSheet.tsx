"use client";

import { useEffect, useState } from "react";
import { BottomSheet } from "@/components/dashboard/BottomSheet";
import { InspirationPlaceholder } from "@/components/dashboard/InspirationPlaceholder";
import { Button } from "@/components/ui/button";
import { maxBatchFor, VALID_GPT_SIZES } from "@/lib/ai/ai-image-models";
import { AI_VIDEO_MODELS } from "@/lib/ai/ai-video-models";
import { cn } from "@/lib/utils";
import type { InspirationItem } from "@/lib/dashboard/inspiration-catalog";

export type InspirationVariation = {
  mode: "image" | "video";
  prompt: string;
  shape: string;
  count: number;
};
interface InspirationVariationSheetProps {
  item: InspirationItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate?: (variation: InspirationVariation) => void;
  onStartFromScratch?: (mode: "image" | "video") => void;
}
const IMAGE_SHAPES = VALID_GPT_SIZES;
const VIDEO_SHAPES = AI_VIDEO_MODELS[
  "seedance-2-0"
].options.ratio.choices.filter((shape) => shape !== "adaptive");
const shapeLabel = (shape: string) =>
  shape === "1:1"
    ? "Square (1:1)"
    : shape === "9:16"
      ? "Portrait (9:16)"
      : shape === "16:9"
        ? "Landscape (16:9)"
        : shape;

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
      setMode(item.type);
      setPrompt(item.prompt);
      setShape(item.type === "image" ? "1:1" : "16:9");
      setCount(1);
    }
  }, [item]);
  if (!item) return null;
  const shapes = mode === "image" ? IMAGE_SHAPES : VIDEO_SHAPES;
  const imageCounts = Array.from(
    { length: maxBatchFor("seedream") },
    (_, index) => index + 1,
  );
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Make something like ${item.title}`}
      description="Choose a direction, then continue in the studio."
      footer={
        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => onStartFromScratch?.(mode)}
          >
            Start from scratch
          </Button>
          <Button
            className="min-h-11"
            onClick={() => onCreate?.({ mode, prompt, shape, count })}
          >
            Create {mode}
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <InspirationPlaceholder
          type={item.type}
          title={item.title}
          alt={item.alt}
          previewSrc={item.previewSrc}
          posterSrc={item.posterSrc}
          width={item.width}
          height={item.height}
        />
        <div className="space-y-2">
          <label
            htmlFor="variation-prompt"
            className="text-sm font-medium text-foreground"
          >
            Change the prompt
          </label>
          <textarea
            id="variation-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            className="min-h-28 w-full rounded-sm border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-foreground">
            Output type
          </legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(["image", "video"] as const).map((option) => (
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
                  "min-h-11 border px-3 text-sm font-medium capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  mode === option
                    ? "border-primary text-primary"
                    : "border-border text-foreground",
                )}
              >
                {option}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-medium text-foreground">Shape</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {shapes.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setShape(option)}
                aria-pressed={shape === option}
                className={cn(
                  "min-h-11 border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  shape === option
                    ? "border-primary text-primary"
                    : "border-border",
                )}
              >
                {shapeLabel(option)}
              </button>
            ))}
          </div>
        </fieldset>
        {mode === "image" && (
          <fieldset>
            <legend className="text-sm font-medium text-foreground">
              How many images?
            </legend>
            <div className="mt-2 flex gap-2">
              {imageCounts.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setCount(option)}
                  aria-pressed={count === option}
                  className={cn(
                    "min-h-11 border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    count === option
                      ? "border-primary text-primary"
                      : "border-border",
                  )}
                >
                  {option} {option === 1 ? "image" : "images"}
                </button>
              ))}
            </div>
          </fieldset>
        )}
      </div>
    </BottomSheet>
  );
}
