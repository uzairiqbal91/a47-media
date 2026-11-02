import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Copy, Download, ImagePlus } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { ImagePreviewDialog } from "./ImagePreviewDialog";

const image = {
  src: "https://media.example/preview.png",
  alt: "Blue editorial poster",
  title: "Blue editorial poster",
  prompt: "A blue editorial poster with geometric shapes",
  createdAt: "2026-09-01T08:00:00.000Z",
  model: { label: "Seedream 5.0", provider: "BytePlus" },
  size: "2K",
  quality: "High",
};

function renderDialog(
  overrides: Partial<React.ComponentProps<typeof ImagePreviewDialog>> = {},
) {
  const onDelete = vi.fn().mockResolvedValue(undefined);
  const props: React.ComponentProps<typeof ImagePreviewDialog> = {
    open: true,
    identityKey: "image-1",
    image,
    onOpenChange: vi.fn(),
    onNext: vi.fn(),
    primaryAction: {
      label: "Primary action",
      icon: Download,
      onSelect: vi.fn(),
    },
    secondaryActions: [
      { label: "First secondary", icon: ImagePlus, onSelect: vi.fn() },
      { label: "Second secondary", icon: Copy, onSelect: vi.fn() },
      { label: "Regenerate", icon: Copy, onSelect: vi.fn() },
    ],
    moreActions: [{ label: "Copy URL", icon: Copy, onSelect: vi.fn() }],
    onDelete,
    ...overrides,
  };

  return { ...render(<ImagePreviewDialog {...props} />), onDelete };
}

describe("ImagePreviewDialog", () => {
  it("renders on the one preview frame with a light panel and hides unavailable navigation", () => {
    renderDialog({
      image: { ...image, references: ["https://media.example/reference.png"] },
    });

    expect(screen.getByRole("dialog", { name: image.title })).toHaveClass(
      "theme-creator",
      "theme-a47",
    );
    expect(screen.getByRole("group", { name: "Image viewer" })).toBeInTheDocument();
    expect(
      screen.getByRole("complementary", { name: "Image details" }),
    ).toHaveClass("bg-card", "text-foreground");
    expect(screen.getByTestId("image-preview-media")).toHaveClass(
      "rounded-card",
    );
    expect(screen.getByRole("button", { name: "Primary action" })).toHaveClass(
      "rounded-control",
    );
    expect(screen.getByRole("button", { name: "First secondary" })).toHaveClass(
      "rounded-control",
    );
    expect(
      screen.getByRole("button", { name: "Previous creation" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Next creation" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveClass(
      "rounded-full",
    );
    expect(
      screen.getByRole("button", { name: "Close image preview" }),
    ).toHaveAttribute("data-recipe-close");
    expect(screen.queryByText("1 / 2")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Prompt" })).toHaveClass(
      "!font-sans",
    );
    expect(screen.getByRole("heading", { name: "References" })).toHaveClass(
      "!font-sans",
    );
    expect(
      screen.getByRole("button", { name: "First secondary" }).parentElement,
    ).toHaveClass("grid-cols-1");
    expect(
      screen.getByRole("button", { name: "First secondary" }).parentElement,
    ).not.toHaveClass("sm:grid-cols-2");
    const providerMark = screen
      .getByText("Seedream 5.0")
      .closest("dd")
      ?.querySelector("img")?.parentElement;
    expect(providerMark?.querySelector("img")).toHaveAttribute(
      "src",
      "/provider-marks/byteplus.svg",
    );
    expect(providerMark).toHaveClass("rounded-control");
    expect(screen.getByRole("button", { name: "Delete image" })).toHaveClass(
      "justify-center",
    );
  });

  it("fits the complete generated image inside the preview without cropping", () => {
    renderDialog();

    expect(screen.getByTestId("image-preview-media")).toHaveClass(
      "h-full",
      "overflow-hidden",
    );
    expect(screen.getByRole("img", { name: image.alt })).toHaveClass(
      "max-h-full",
      "max-w-full",
      "object-contain",
    );
  });

  it("places infrequent actions in the More menu", async () => {
    const user = userEvent.setup();
    renderDialog();

    expect(
      screen.queryByRole("menuitem", { name: "Copy URL" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menu")).toHaveClass("theme-creator");
    expect(
      screen.getByRole("menuitem", { name: "Copy URL" }),
    ).toBeInTheDocument();
  });

  it("requires inline confirmation, supports cancellation, and resets for another image", async () => {
    const user = userEvent.setup();
    const { onDelete, rerender } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Delete image" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("Delete image?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel delete" }));
    expect(screen.queryByText("Delete image?")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete image" }));
    await user.click(screen.getByRole("button", { name: "Confirm delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);

    rerender(
      <ImagePreviewDialog
        open
        identityKey="image-2"
        image={{
          ...image,
          src: "https://media.example/next.png",
          title: "Next image",
        }}
        onOpenChange={vi.fn()}
        primaryAction={{
          label: "Primary action",
          icon: Download,
          onSelect: vi.fn(),
        }}
        secondaryActions={[
          { label: "First secondary", icon: ImagePlus, onSelect: vi.fn() },
          { label: "Second secondary", icon: Copy, onSelect: vi.fn() },
          { label: "Regenerate", icon: Copy, onSelect: vi.fn() },
        ]}
        onDelete={onDelete}
      />,
    );

    expect(screen.queryByText("Delete image?")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete image" }),
    ).toBeInTheDocument();
  });

  it("navigates with the arrow keys", async () => {
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    renderDialog({ onPrevious, onNext });

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onPrevious).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("does not navigate from a title input or while closed", async () => {
    const user = userEvent.setup();
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    const { rerender } = renderDialog({
      onPrevious,
      onNext,
      titleContent: (
        <input
          aria-label="Editable title"
          defaultValue="Blue editorial poster"
        />
      ),
    });

    await user.click(screen.getByRole("textbox", { name: "Editable title" }));
    await user.keyboard("{ArrowLeft}{ArrowRight}");
    expect(onPrevious).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();

    rerender(
      <ImagePreviewDialog
        open={false}
        identityKey="image-1"
        image={image}
        onOpenChange={vi.fn()}
        onPrevious={onPrevious}
        onNext={onNext}
        primaryAction={{
          label: "Primary action",
          icon: Download,
          onSelect: vi.fn(),
        }}
        secondaryActions={[
          { label: "First secondary", icon: ImagePlus, onSelect: vi.fn() },
          { label: "Second secondary", icon: Copy, onSelect: vi.fn() },
          { label: "Regenerate", icon: Copy, onSelect: vi.fn() },
        ]}
        onDelete={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    await user.keyboard("{ArrowLeft}{ArrowRight}");
    expect(onPrevious).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("prioritizes a delete failure over an external error, resets confirmation, and blocks duplicate requests", async () => {
    const user = userEvent.setup();
    let rejectDelete: ((reason: Error) => void) | undefined;
    const onDelete = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        }),
    );
    renderDialog({ onDelete, error: "External error" });

    await user.click(screen.getByRole("button", { name: "Delete image" }));
    const confirm = screen.getByRole("button", { name: "Confirm delete" });
    await user.click(confirm);
    await user.click(confirm);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(confirm).toBeDisabled();

    rejectDelete?.(new Error("Delete failed"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Delete failed");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText("External error")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete image" }),
    ).toBeInTheDocument();
  });
});
