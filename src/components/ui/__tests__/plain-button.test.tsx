import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { PlainButton } from "../plain-button"

describe("PlainButton", () => {
  it("defaults to type=button and keeps the caller's classes", () => {
    render(<PlainButton className="rounded-card bg-muted p-0">Open</PlainButton>)
    const b = screen.getByRole("button", { name: "Open" })
    expect(b).toHaveAttribute("type", "button")
    expect(b).toHaveClass("rounded-card", "bg-muted", "p-0", "focus-visible:ring-2")
    expect(b.className).not.toMatch(/inline-flex|text-sm|\[&_svg\]/)
  })
  it("passes type=submit through", () => {
    render(<PlainButton type="submit">Send</PlainButton>)
    expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("type", "submit")
  })
})
