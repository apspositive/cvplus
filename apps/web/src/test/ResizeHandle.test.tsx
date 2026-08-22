import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { ResizeHandle } from "@cvgood/ui";

describe("ResizeHandle", () => {
  afterEach(() => {
    document.body.classList.remove("resizing");
    vi.restoreAllMocks();
  });

  it("renders a labelled vertical separator", () => {
    render(<ResizeHandle label="Resize explorer column" />);
    const handle = screen.getByRole("separator", { name: "Resize explorer column" });
    expect(handle).toHaveAttribute("aria-orientation", "vertical");
    expect(handle).toHaveAttribute("tabindex", "0");
  });

  it("reports deltas while dragging and cleans up on release", () => {
    const onResizeStart = vi.fn();
    const onResize = vi.fn();
    const onResizeEnd = vi.fn();
    render(
      <ResizeHandle
        label="split"
        onResizeStart={onResizeStart}
        onResize={onResize}
        onResizeEnd={onResizeEnd}
      />,
    );
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 0, pointerId: 7, clientX: 200 });
    expect(onResizeStart).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains("resizing")).toBe(true);
    expect(handle).toHaveClass("resizing");

    fireEvent.pointerMove(handle, { pointerId: 7, clientX: 230 });
    fireEvent.pointerMove(handle, { pointerId: 7, clientX: 240 });
    expect(onResize).toHaveBeenNthCalledWith(1, 30);
    expect(onResize).toHaveBeenNthCalledWith(2, 40);

    fireEvent.pointerUp(handle, { pointerId: 7, clientX: 240 });
    expect(onResizeEnd).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains("resizing")).toBe(false);
    expect(handle).not.toHaveClass("resizing");
  });

  it("ignores non-primary buttons", () => {
    const onResize = vi.fn();
    render(<ResizeHandle label="split" onResize={onResize} />);
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 2, pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 50 });
    expect(onResize).not.toHaveBeenCalled();
    expect(document.body.classList.contains("resizing")).toBe(false);
  });

  it("steps the boundary with horizontal arrow keys", () => {
    const onStep = vi.fn();
    render(<ResizeHandle label="split" onStep={onStep} />);
    const handle = screen.getByRole("separator");

    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(onStep).toHaveBeenNthCalledWith(1, 1);
    expect(onStep).toHaveBeenNthCalledWith(2, -1);
    expect(onStep).toHaveBeenCalledTimes(2); // vertical ignores up/down
  });

  it("uses up/down for the horizontal variant", () => {
    const onStep = vi.fn();
    render(<ResizeHandle orientation="horizontal" label="split" onStep={onStep} />);
    const handle = screen.getByRole("separator");
    expect(handle).toHaveAttribute("aria-orientation", "horizontal");
    expect(handle).toHaveClass("resize-handle-h");

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(onStep).toHaveBeenNthCalledWith(1, 1);
    expect(onStep).toHaveBeenNthCalledWith(2, -1);
    expect(onStep).toHaveBeenCalledTimes(2); // horizontal ignores left/right
  });
});
