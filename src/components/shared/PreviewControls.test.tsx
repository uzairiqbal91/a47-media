import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PreviewDeleteControl } from "./PreviewControls";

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
