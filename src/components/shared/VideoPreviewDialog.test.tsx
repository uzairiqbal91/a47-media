import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calculateSeedance25ReservationCredits } from "@/lib/ai/seedance-2-5-pricing";
import { CreditBalanceSnapshotProvider } from "@/components/credits/CreditBalanceProvider";
import {
  VideoPreviewDialog,
  type VideoPreviewItem,
} from "./VideoPreviewDialog";

const videoUtils = vi.hoisted(() => ({
  copyToClipboard: vi.fn(),
  downloadFile: vi.fn(),
  formatElapsed: vi.fn(() => "1m 5s"),
}));

const showcaseActions = vi.hoisted(() => ({ promoteToShowcaseAction: vi.fn() }));

vi.mock("@/components/ai-videos/utils", () => videoUtils);
vi.mock("@/app/dashboard/showcase-review/actions", () => showcaseActions);
vi.mock("@/components/shared/CreatorVideoPostDialog", () => ({
  CreatorVideoPostDialog: ({ onOpenChange }: { onOpenChange: (open: boolean) => void }) => <div role="dialog" aria-label="Post video"><button onClick={() => onOpenChange(false)}>Close post journey</button></div>,
}));

const completedVideo: VideoPreviewItem = {
  key: "video:22222222-2222-4222-8222-222222222222",
  id: "22222222-2222-4222-8222-222222222222",
  type: "video",
  title: "Ocean passage",
  createdAt: "2026-09-01T08:00:00.000Z",
  status: "completed",
  refunded: true,
  isFavorite: false,
  mediaUrl: "https://media.example/ocean-passage.mp4",
  posterUrl: "https://media.example/ocean-passage.jpg",
  durationSeconds: 8,
  prompt: "A sea turtle glides through a sunlit reef",
  model: "seedance-2-0",
  provider: "byteplus",
  negativePrompt: "Text overlays",
  videoOptions: {
    resolution: "1080p",
    ratio: "9:16",
    firstFrameUrl: "https://media.example/first.jpg",
    lastFrameUrl: "https://media.example/last.jpg",
    imgUrl: "https://media.example/input.jpg",
    media: [
      {
        type: "image",
        url: "https://media.example/media-reference.jpg",
        name: "Reef palette",
      },
    ],
    referenceImageUrls: ["https://media.example/style.jpg"],
    referenceUrls: ["https://media.example/gemini-reference.jpg"],
    editVideoUrl: "https://media.example/gemini-edit.mp4",
    audioUrl: "https://media.example/custom-audio.mp3",
    motionControl: true,
    motionVideoUrl: "https://media.example/motion.mp4",
    motionImageUrl: "https://media.example/character.jpg",
    references: [
      {
        type: "image",
        url: "https://media.example/multimodal-image.jpg",
        role: "reference_image",
        fileName: "Lighting reference",
      },
      {
        type: "video",
        url: "https://media.example/multimodal-video.mp4",
        role: "reference_video",
        fileName: "Camera reference",
      },
      {
        type: "audio",
        url: "https://media.example/multimodal-audio.mp3",
        role: "reference_audio",
        fileName: "Sound reference",
      },
    ],
  },
};

function renderDialog(
  overrides: Partial<React.ComponentProps<typeof VideoPreviewDialog>> = {},
) {
  const props: React.ComponentProps<typeof VideoPreviewDialog> = {
    open: true,
    item: completedVideo,
    onOpenChange: vi.fn(),
    onPrevious: vi.fn(),
    onNext: vi.fn(),
    onUpdate: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onCancel: vi.fn().mockResolvedValue(undefined),
    onPrefill: vi.fn(),
    ...overrides,
  };

  return { ...render(<VideoPreviewDialog {...props} />), props };
}

beforeEach(() => {
  videoUtils.copyToClipboard.mockReset().mockResolvedValue(undefined);
  videoUtils.downloadFile.mockReset().mockResolvedValue(undefined);
  videoUtils.formatElapsed.mockReset().mockReturnValue("1m 5s");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("VideoPreviewDialog states", () => {
  it("renders completed media, useful details, references, and the binding action hierarchy", () => {
    renderDialog();

    const title = screen.getByRole("heading", { name: "Ocean passage" });
    expect(title.parentElement).toContainElement(
      screen.getByRole("button", { name: "Rename creation" }),
    );
    expect(
      screen.getByRole("button", { name: "Favourite Ocean passage" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("button", { name: "Close video preview" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/2026.*· Completed/)).toBeInTheDocument();

    const media = screen.getByTestId("video-preview-media");
    expect(media).toHaveClass("rounded-[22px]", "overflow-hidden");
    const video = within(media).getByLabelText("Play Ocean passage");
    expect(video).toHaveAttribute("src", completedVideo.mediaUrl);
    expect(video).toHaveAttribute("poster", completedVideo.posterUrl);
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("autoplay");
    expect(video).toHaveAttribute("playsinline");
    expect(video).toHaveAttribute("preload", "auto");

    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.getByText("Seedance 2.0")).toBeInTheDocument();
    expect(screen.getByText("Resolution")).toBeInTheDocument();
    expect(screen.getByText("1080p")).toBeInTheDocument();
    expect(screen.getByText("Aspect ratio")).toBeInTheDocument();
    expect(screen.getByText("9:16")).toBeInTheDocument();
    expect(screen.getByText("Duration")).toBeInTheDocument();
    expect(screen.getByText("8s")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "References" })).toBeInTheDocument();
    expect(screen.getByAltText("First frame")).toHaveAttribute(
      "src",
      "https://media.example/first.jpg",
    );
    expect(screen.getByAltText("1 · Lighting reference")).toBeInTheDocument();
    expect(screen.getByLabelText("2 · Camera reference").tagName).toBe("VIDEO");
    expect(screen.getByLabelText("3 · Sound reference")).toBeInTheDocument();
    expect(screen.getByAltText("Gemini reference 1")).toHaveAttribute(
      "src",
      "https://media.example/gemini-reference.jpg",
    );
    expect(screen.getByLabelText("Edit video").tagName).toBe("VIDEO");
    expect(screen.getByLabelText("Custom audio").querySelector("svg")).toHaveClass(
      "lucide-audio-lines",
    );

    const actions = within(
      screen.getByTestId("video-preview-actions"),
    ).getAllByRole("button");
    expect(actions.map((button) => button.textContent)).toEqual([
      "Download",
      "Refine video",
      "Extend video",
      "Copy prompt",
      "Delete",
    ]);
    expect(actions[0]).toHaveClass("bg-primary", "rounded-[14px]");
    expect(actions[1]).toHaveClass("rounded-[14px]");
    expect(actions[2]).toHaveClass("rounded-[14px]");
    expect(screen.queryByText(/credits|refunded|charged/i)).not.toBeInTheDocument();
  });

  it("shows only Copy prompt and Cancel generation while processing", () => {
    renderDialog({
      item: {
        ...completedVideo,
        status: "pending",
        mediaUrl: null,
        posterUrl: null,
        queuePosition: 3,
      },
    });

    expect(screen.getByTestId("video-preview-media")).toHaveClass(
      "rounded-[22px]",
      "overflow-hidden",
    );
    expect(screen.getByText("Generating")).toBeInTheDocument();
    expect(screen.getByText("Position 3 in queue")).toBeInTheDocument();
    expect(screen.getByText("Elapsed 1m 5s")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("video-preview-actions"))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Extend video", "Copy prompt", "Cancel generation"]);
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    expect(screen.queryByText(/credits|refunded|charged/i)).not.toBeInTheDocument();
  });

  it("shows categorized failure copy with Try again, Copy prompt, and Delete", () => {
    renderDialog({
      item: {
        ...completedVideo,
        status: "failed",
        mediaUrl: null,
        errorMessage: "Generation timed out at provider",
      },
    });

    expect(screen.getByText(/There was a problem making your video/)).toBeInTheDocument();
    expect(screen.getByText(/Please try again/)).toBeInTheDocument();
    expect(
      within(screen.getByTestId("video-preview-actions"))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Try again", "Extend video", "Copy prompt", "Delete"]);
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    expect(screen.queryByText(/credits|refunded|charged/i)).not.toBeInTheDocument();
  });

  it("shows Create again, Copy prompt, and Delete after cancellation", () => {
    renderDialog({
      item: { ...completedVideo, status: "cancelled", mediaUrl: null },
    });

    expect(screen.getByText("Generation cancelled")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("video-preview-actions"))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Create again", "Extend video", "Copy prompt", "Delete"]);
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    expect(screen.queryByText(/credits|refunded|charged/i)).not.toBeInTheDocument();
  });

  it("omits Download when completed media is unavailable", () => {
    renderDialog({ item: { ...completedVideo, mediaUrl: null } });

    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
  });
});

describe("VideoPreviewDialog interactions", () => {
  it("downloads, prefills completed video refinement, and temporarily confirms prompt copying", async () => {
    vi.useFakeTimers();
    const onPrefill = vi.fn();
    renderDialog({ onPrefill });

    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(videoUtils.downloadFile).toHaveBeenCalledWith(
      completedVideo.mediaUrl,
      "ai-video-22222222.mp4",
    );

    fireEvent.click(screen.getByRole("button", { name: "Refine video" }));
    expect(onPrefill).toHaveBeenCalledWith(completedVideo);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }));
    });
    expect(videoUtils.copyToClipboard).toHaveBeenCalledWith(completedVideo.prompt);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByRole("button", { name: "Copy prompt" })).toBeInTheDocument();
  });

  it("renames on Enter and blur, cancels on Escape, and keeps arrow navigation out of the title field", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    renderDialog({ onUpdate, onPrevious, onNext });

    await user.click(screen.getByRole("button", { name: "Rename creation" }));
    const titleInput = screen.getByRole("textbox", { name: "Creation title" });
    await user.clear(titleInput);
    await user.type(titleInput, "Coral crossing{ArrowLeft}{ArrowRight}{Enter}");
    expect(onPrevious).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalledWith(completedVideo, {
      title: "Coral crossing",
    });

    await user.click(screen.getByRole("button", { name: "Rename creation" }));
    await user.clear(screen.getByRole("textbox", { name: "Creation title" }));
    await user.type(screen.getByRole("textbox", { name: "Creation title" }), "Blur title");
    await user.tab();
    expect(onUpdate).toHaveBeenLastCalledWith(completedVideo, {
      title: "Blur title",
    });

    await user.click(screen.getByRole("button", { name: "Rename creation" }));
    await user.clear(screen.getByRole("textbox", { name: "Creation title" }));
    await user.type(screen.getByRole("textbox", { name: "Creation title" }), "Discarded{Escape}");
    expect(screen.queryByRole("textbox", { name: "Creation title" })).not.toBeInTheDocument();
    expect(onUpdate).toHaveBeenCalledTimes(2);
  });

  it("rolls back an optimistic favourite and exposes the rejected update message", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn().mockRejectedValue(new Error("Favourite was not saved"));
    renderDialog({ onUpdate });

    const favourite = screen.getByRole("button", {
      name: "Favourite Ocean passage",
    });
    await user.click(favourite);

    expect(onUpdate).toHaveBeenCalledWith(completedVideo, {
      isFavorite: true,
    });
    expect(favourite).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Favourite was not saved",
    );
  });

  it("awaits cancellation and reports a rejected cancellation", async () => {
    const user = userEvent.setup();
    let rejectCancel: ((reason: Error) => void) | undefined;
    const onCancel = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const processing = {
      ...completedVideo,
      status: "processing",
      mediaUrl: null,
    };
    renderDialog({ item: processing, onCancel });

    const cancel = screen.getByRole("button", { name: "Cancel generation" });
    await user.click(cancel);
    expect(onCancel).toHaveBeenCalledWith(processing);
    expect(cancel).toBeDisabled();

    rejectCancel?.(new Error("Cancellation could not be confirmed"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cancellation could not be confirmed",
    );
    expect(cancel).not.toBeDisabled();
  });

  it("requires delete confirmation, awaits deletion, closes on success, and reports rejection", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    let resolveDelete: (() => void) | undefined;
    const onDelete = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );
    const first = renderDialog({ onDelete, onOpenChange });

    await user.click(screen.getByRole("button", { name: "Delete video" }));
    expect(onDelete).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Confirm delete" });
    await user.click(confirm);
    expect(onDelete).toHaveBeenCalledWith(completedVideo);
    expect(confirm).toBeDisabled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    resolveDelete?.();
    await act(async () => undefined);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    first.unmount();

    const rejectedDelete = vi.fn().mockRejectedValue(new Error("Delete failed"));
    const second = renderDialog({ onDelete: rejectedDelete });
    await user.click(screen.getByRole("button", { name: "Delete video" }));
    await user.click(screen.getByRole("button", { name: "Confirm delete" }));
    expect(await screen.findByText("Delete failed")).toBeInTheDocument();
    second.unmount();
  });

  it.each([
    ["failed", "Try again"],
    ["cancelled", "Create again"],
  ])("prefills from the %s action", async (status, label) => {
    const user = userEvent.setup();
    const onPrefill = vi.fn();
    const item = { ...completedVideo, status, mediaUrl: null };
    renderDialog({ item, onPrefill });

    await user.click(screen.getByRole("button", { name: label }));
    expect(onPrefill).toHaveBeenCalledWith(item);
  });

  it.each([
    {
      status: "completed",
      label: "Refine video",
      onPrefill: () => {
        throw new Error("Refinement could not be prepared");
      },
      message: "Refinement could not be prepared",
    },
    {
      status: "failed",
      label: "Try again",
      onPrefill: () => Promise.reject(new Error("Retry could not be prepared")),
      message: "Retry could not be prepared",
    },
    {
      status: "cancelled",
      label: "Create again",
      onPrefill: () =>
        Promise.reject(new Error("Creation could not be prepared")),
      message: "Creation could not be prepared",
    },
  ])("surfaces $label prefill failures inside the dialog", async ({
    status,
    label,
    onPrefill,
    message,
  }) => {
    const user = userEvent.setup();
    renderDialog({
      item: {
        ...completedVideo,
        status,
        mediaUrl: status === "completed" ? completedVideo.mediaUrl : null,
      },
      onPrefill,
    });

    await user.click(screen.getByRole("button", { name: label }));

    expect(
      await within(
        screen.getByRole("complementary", { name: "Video details" }),
      ).findByRole("alert"),
    ).toHaveTextContent(message);
  });

  it.each(["live", "new-direction"] as const)("offers 1080p in dollars on a fresh %s preview and hides it otherwise", (appearance) => {
    const credits = calculateSeedance25ReservationCredits(5, "without-reference-video", 0, "1080p");
    const preview: VideoPreviewItem = {
      ...completedVideo,
      model: "seedance-2-5",
      seedanceDraftRole: "preview",
      createdAt: new Date().toISOString(),
      durationSeconds: 5,
      videoOptions: { resolution: "480p", duration: 5, ratio: "9:16" },
    };

    const { unmount, rerender, props } = renderDialog({ item: preview, appearance });
    rerender(
      <CreditBalanceSnapshotProvider balance={375} usage={{
        plan: "creator", weeklyLimitCents: credits * 4, usedCents: 0,
        extraCents: 0, resetsAt: "2026-10-11T12:00:00.000Z", isStaff: false,
      }}>
        <VideoPreviewDialog {...props} />
      </CreditBalanceSnapshotProvider>,
    );
    expect(screen.getByRole("button", { name: `Make this 1080p · $${(credits / 100).toFixed(2)}` })).toBeInTheDocument();
    expect(screen.getByTestId("usage-cost-hint")).toHaveTextContent("About 25% of your week");
    expect(screen.queryByText(/credits/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeInTheDocument();
    unmount();

    renderDialog({
      appearance,
      item: {
        ...preview,
        createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
      },
    });
    expect(screen.queryByRole("button", { name: /Make this 1080p/ })).not.toBeInTheDocument();
  });

  // ENG-1453 — the person sees the 1080p started, can open it, and is not invited to press again.
  it.each(["live", "new-direction"] as const)("says the 1080p started on a %s preview and opens it", async (appearance) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "final-1", status: "pending" }), { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const onPromoted = vi.fn();
    const onOpenVideo = vi.fn();
    renderDialog({
      appearance,
      onPromoted,
      onOpenVideo,
      item: {
        ...completedVideo,
        model: "seedance-2-5",
        seedanceDraftRole: "preview",
        createdAt: new Date().toISOString(),
        durationSeconds: 5,
        videoOptions: { resolution: "480p", duration: 5, ratio: "9:16" },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Make this 1080p/ }));

    expect(await screen.findByText("Making your 1080p. It will be in your Library in about a minute.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/ai-videos/${completedVideo.id}/promote`, { method: "POST" });
    expect(onPromoted).toHaveBeenCalledWith("final-1");
    expect(screen.getByRole("button", { name: "1080p started" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Open the 1080p" }));
    expect(onOpenVideo).toHaveBeenCalledWith("final-1");
    vi.unstubAllGlobals();
  });

  it("renders uploaded video and uploaded images under references for motion transfer / genjutsu", () => {
    const genjutsuVideo: VideoPreviewItem = {
      ...completedVideo,
      model: "genjutsu-motion-transfer",
      videoOptions: {
        videoUrl: "https://media.example/dance-source.mp4",
        imageUrls: [
          "https://media.example/face-1.jpg",
          "https://media.example/face-2.jpg",
        ],
      },
    };

    renderDialog({ item: genjutsuVideo });

    expect(screen.getByRole("heading", { name: "References" })).toBeInTheDocument();
    expect(screen.getByLabelText("Uploaded video").tagName).toBe("VIDEO");
    expect(screen.getByAltText("Uploaded image 1")).toHaveAttribute("src", "https://media.example/face-1.jpg");
    expect(screen.getByAltText("Uploaded image 2")).toHaveAttribute("src", "https://media.example/face-2.jpg");
  });

  it("renders 'Put into Showcase' button for authorized showcase reviewers and handles promotion", async () => {
    const user = userEvent.setup();
    const onPromoteToShowcase = vi.fn().mockResolvedValue(undefined);

    renderDialog({
      item: completedVideo,
      canShowcase: true,
      onPromoteToShowcase,
    });

    const showcaseBtn = screen.getByRole("button", { name: "Put into Showcase" });
    expect(showcaseBtn).toBeInTheDocument();

    await user.click(showcaseBtn);

    expect(onPromoteToShowcase).toHaveBeenCalledWith(completedVideo);
    expect(await screen.findByRole("button", { name: "In Showcase ✓" })).toBeInTheDocument();
    expect(screen.getByText("Added to showcase! Logo branded and published.")).toBeInTheDocument();
  });
});

describe("VideoPreviewDialog · New Direction · Put into Showcase (ENG-1350)", () => {
  it("offers Put into Showcase to staff and publishes once", async () => {
    const user = userEvent.setup();
    const onPromoteToShowcase = vi.fn().mockResolvedValue(undefined);
    renderDialog({ appearance: "new-direction", canShowcase: true, onPromoteToShowcase });

    await user.click(screen.getByRole("button", { name: "Put into Showcase" }));

    expect(onPromoteToShowcase).toHaveBeenCalledTimes(1);
    expect(onPromoteToShowcase).toHaveBeenCalledWith(completedVideo);
    const done = await screen.findByRole("button", { name: "In Showcase ✓" });
    expect(done).toBeDisabled();
    expect(screen.getByText("Added to showcase! Logo branded and published.")).toBeInTheDocument();
  });

  it("hides Put into Showcase from people who can't publish to the showcase", () => {
    renderDialog({ appearance: "new-direction", canShowcase: false });
    expect(screen.queryByRole("button", { name: "Put into Showcase" })).not.toBeInTheDocument();
  });

  it("hides Put into Showcase until the video is finished", () => {
    renderDialog({
      appearance: "new-direction",
      canShowcase: true,
      item: { ...completedVideo, status: "processing", mediaUrl: null },
    });
    expect(screen.queryByRole("button", { name: "Put into Showcase" })).not.toBeInTheDocument();
  });

  it("shows the error and lets staff try again when publishing fails", async () => {
    const user = userEvent.setup();
    const onPromoteToShowcase = vi.fn().mockRejectedValue(new Error("Logo burn failed"));
    renderDialog({ appearance: "new-direction", canShowcase: true, onPromoteToShowcase });

    await user.click(screen.getByRole("button", { name: "Put into Showcase" }));

    expect(await screen.findByText("Logo burn failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Put into Showcase" })).toBeEnabled();
  });

  it("from the Library, shows the server's readable reason instead of the generic render error", async () => {
    const user = userEvent.setup();
    showcaseActions.promoteToShowcaseAction.mockReset().mockResolvedValue({
      ok: false,
      error: "Could not put this video into the showcase: Video generation is not completed",
    });
    renderDialog({ appearance: "new-direction", canShowcase: true });

    await user.click(screen.getByRole("button", { name: "Put into Showcase" }));

    expect(showcaseActions.promoteToShowcaseAction).toHaveBeenCalledTimes(1);
    const formData = showcaseActions.promoteToShowcaseAction.mock.calls[0][0] as FormData;
    expect(formData.get("generationId")).toBe(completedVideo.id);
    expect(
      await screen.findByText("Could not put this video into the showcase: Video generation is not completed"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Put into Showcase" })).toBeEnabled();
  });

  it("from the Library, shows In Showcase once the server action publishes", async () => {
    const user = userEvent.setup();
    showcaseActions.promoteToShowcaseAction.mockReset().mockResolvedValue({ ok: true, id: "showcase-1", title: "Ocean Passage" });
    renderDialog({ appearance: "new-direction", canShowcase: true });

    await user.click(screen.getByRole("button", { name: "Put into Showcase" }));

    expect(await screen.findByRole("button", { name: "In Showcase ✓" })).toBeDisabled();
  });
});

describe("VideoPreviewDialog · New Direction (ENG-1046)", () => {
  it("offers Post for an eligible creator video and closes the whole journey", async () => {
    vi.stubEnv("NEXT_PUBLIC_CREATOR_SOCIAL_POSTING", "true");
    const user = userEvent.setup();
    const { props } = renderDialog({ appearance: "new-direction", item: { ...completedVideo, socialEligible: true } });
    expect(screen.getByRole("button", { name: "Download" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Post" }));
    expect(screen.getByRole("dialog", { name: "Post video" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close post journey" }));
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps Post hidden unless both rollout and source capability are enabled", () => {
    vi.stubEnv("NEXT_PUBLIC_CREATOR_SOCIAL_POSTING", "false");
    const view = renderDialog({ appearance: "new-direction", item: { ...completedVideo, socialEligible: true } });
    expect(screen.queryByRole("button", { name: "Post" })).not.toBeInTheDocument();
    view.unmount();
    vi.stubEnv("NEXT_PUBLIC_CREATOR_SOCIAL_POSTING", "true");
    renderDialog({ appearance: "new-direction", item: { ...completedVideo, socialEligible: false } });
    expect(screen.queryByRole("button", { name: "Post" })).not.toBeInTheDocument();
  });

  it("opens in the dark recipe frame: Download first, the recipe prompt box, negative prompt and references", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({ appearance: "new-direction" });
    const dialog = screen.getByRole("dialog", { name: "Ocean passage" });

    expect(dialog).toHaveClass("theme-a47");
    expect(within(dialog).getByRole("button", { name: "Close" })).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: "Copy prompt" })).toBeInTheDocument();
    expect(within(dialog).getByText("Negative prompt")).toBeInTheDocument();
    expect(within(dialog).getByText("References")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Download" }));
    expect(videoUtils.downloadFile).toHaveBeenCalledWith(completedVideo.mediaUrl, "ai-video-22222222.mp4");

    await user.click(within(dialog).getByRole("button", { name: "Refine video" }));
    expect(props.onPrefill).toHaveBeenCalledWith(completedVideo);
  });

  it("hides Delete while the video is still generating and offers Cancel", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({ appearance: "new-direction", item: { ...completedVideo, status: "processing", mediaUrl: null } });
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel generation" }));
    expect(props.onCancel).toHaveBeenCalled();
  });
});
