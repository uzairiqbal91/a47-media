import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtendVideoAction } from "./ExtendVideoAction";

const finished = { id: "vid-1", status: "completed", mediaUrl: "https://cdn/v.mp4", durationSeconds: 8 };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("ExtendVideoAction", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is greyed out with the reason when the video is not finished", () => {
    render(<ExtendVideoAction item={{ ...finished, status: "processing", mediaUrl: null }} />);
    expect(screen.getByRole("button", { name: "Extend video" })).toBeDisabled();
    expect(screen.getByText("Only a finished video can be extended.")).toBeInTheDocument();
  });

  it("prepares the clip, starts a Seedance extend and reports the new video", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ url: "https://cdn/user-1/uploads/extend-vid-1.mp4", durationSec: 8 }))
      .mockResolvedValueOnce(json({ ids: ["new-1"] }, 202));
    vi.stubGlobal("fetch", fetchMock);
    const onStarted = vi.fn();
    const user = userEvent.setup();

    render(<ExtendVideoAction item={finished} onStarted={onStarted} />);
    await user.click(screen.getByRole("button", { name: "Extend video" }));
    await user.click(screen.getByRole("radio", { name: "+10s" }));
    await user.type(screen.getByRole("textbox"), "She walks away");
    await user.click(screen.getByRole("button", { name: /^Extend \+10s/ }));

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith("new-1"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/ai-videos/vid-1/extend-source");
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body).toMatchObject({
      prompt: "Extend @Video 1: She walks away",
      model: "seedance-2-5",
      options: {
        duration: 10,
        omniReferenceTaskType: "extend",
        references: [{ role: "reference_video", url: "https://cdn/user-1/uploads/extend-vid-1.mp4", durationSec: 8 }],
      },
    });
    expect(screen.getByRole("status")).toHaveTextContent(/new video/);
  });

  it("shows the server's reason when the clip cannot be prepared", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ error: "Seedance can extend a clip between 4 and 30 seconds." }, 400)));
    const user = userEvent.setup();

    render(<ExtendVideoAction item={{ ...finished, durationSeconds: null }} />);
    await user.click(screen.getByRole("button", { name: "Extend video" }));
    await user.click(screen.getByRole("button", { name: /^Extend \+5s/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/between 4 and 30/);
  });

  it("sends a prequel with its own default prompt when the box is left empty", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ url: "https://cdn/user-1/uploads/extend-vid-1.mp4", durationSec: 8 }))
      .mockResolvedValueOnce(json({ ids: ["new-2"] }, 202));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<ExtendVideoAction item={finished} />);
    await user.click(screen.getByRole("button", { name: "Extend video" }));
    expect(screen.getByRole("radio", { name: /Sequel/ })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: /Prequel/ }));
    expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "What happened just before");
    await user.click(screen.getByRole("button", { name: /^Extend \+5s/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).prompt)
      .toBe("Extend @Video 1 backwards, ending on its first frame: What happened just before");
  });

  it("prices from the ordered length when the measured length is missing", async () => {
    const user = userEvent.setup();
    render(<ExtendVideoAction item={{ ...finished, durationSeconds: null, videoOptions: { duration: 5 } }} />);
    await user.click(screen.getByRole("button", { name: "Extend video" }));
    expect(screen.getByRole("button", { name: /^Extend \+5s · \$/ })).toBeInTheDocument();
  });
});
