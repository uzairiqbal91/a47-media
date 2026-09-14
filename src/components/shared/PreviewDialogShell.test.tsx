import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PreviewDeleteControl, PreviewDialogShell } from "./PreviewDialogShell";

function renderShell(
  overrides: Partial<React.ComponentProps<typeof PreviewDialogShell>> = {},
) {
  const onPrevious = vi.fn();
  const onNext = vi.fn();
  const onOpenChange = vi.fn();
  const props: React.ComponentProps<typeof PreviewDialogShell> = {
    open: true,
    identityKey: "video:one",
    title: "First video",
    mediaLabel: "Video viewer",
    detailsLabel: "Video details",
    media: <div>media</div>,
    details: <div>details</div>,
    onOpenChange,
    onPrevious,
    onNext,
    accessibleTitleOnly: true,
    ...overrides,
  };

  return {
    ...render(<PreviewDialogShell {...props} />),
    onPrevious,
    onNext,
    onOpenChange,
  };
}

describe("PreviewDialogShell", () => {
  it("renders the desktop frame, mobile header, and conditional navigation", () => {
    renderShell({ onPrevious: undefined });

    expect(screen.getByRole("dialog", { name: "First video" })).toHaveClass(
      "lg:rounded-[28px]",
    );
    expect(screen.getByRole("heading", { name: "First video" })).toHaveClass(
      "sr-only",
    );
    expect(screen.getByTestId("preview-dialog-mobile-header")).toHaveClass(
      "lg:hidden",
    );
    expect(
      screen.getByRole("region", { name: "Video viewer" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("complementary", { name: "Video details" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Previous" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toHaveClass(
      "h-11",
      "w-11",
      "rounded-full",
    );
  });

  it("navigates on arrow keys outside editable fields and passes Escape through", async () => {
    const user = userEvent.setup();
    const onEscapeKeyDown = vi.fn();
    const { onPrevious, onNext } = renderShell({
      details: <input aria-label="Editable title" defaultValue="First video" />,
      onEscapeKeyDown,
    });

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onPrevious).toHaveBeenCalledOnce();
    expect(onNext).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("textbox", { name: "Editable title" }));
    await user.keyboard("{ArrowLeft}{ArrowRight}");
    expect(onPrevious).toHaveBeenCalledOnce();
    expect(onNext).toHaveBeenCalledOnce();

    await user.keyboard("{Escape}");
    expect(onEscapeKeyDown).toHaveBeenCalledOnce();
  });

  it("leaves arrow keys to native media and interactive descendants", () => {
    const { onPrevious, onNext } = renderShell({
      media: <video aria-label="Preview player" controls />,
      details: <button type="button"><span>Nested control</span></button>,
    });

    fireEvent.keyDown(screen.getByLabelText("Preview player"), { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByText("Nested control"), { key: "ArrowRight" });
    expect(onPrevious).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
  });
});

describe("PreviewDeleteControl", () => {
  it("resets confirmation when identity changes and supports cancellation", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <PreviewDeleteControl
        identityKey="video:one"
        noun="video"
        onDelete={onDelete}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Delete video" }));
    expect(screen.getByText("Delete video?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel delete" }));
    expect(screen.queryByText("Delete video?")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete video" }));
    rerender(
      <PreviewDeleteControl
        identityKey="video:two"
        noun="video"
        onDelete={onDelete}
      />,
    );
    expect(screen.queryByText("Delete video?")).not.toBeInTheDocument();
  });

  it("displays failures and prevents duplicate submissions", async () => {
    const user = userEvent.setup();
    let rejectDelete: ((reason: Error) => void) | undefined;
    const onDelete = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        }),
    );
    render(
      <PreviewDeleteControl
        identityKey="video:one"
        noun="video"
        onDelete={onDelete}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Delete video" }));
    const confirm = screen.getByRole("button", { name: "Confirm delete" });
    await user.click(confirm);
    await user.click(confirm);
    expect(onDelete).toHaveBeenCalledOnce();
    expect(confirm).toBeDisabled();

    rejectDelete?.(new Error("Delete failed"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Delete failed");
    expect(
      screen.getByRole("button", { name: "Delete video" }),
    ).toBeInTheDocument();
  });
});
