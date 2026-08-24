import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ImageEditor from "../components/ImageEditor";
import * as client from "../api/client";
import { useStore } from "../store/useStore";

vi.mock("../api/client", () => ({
  imageRawUrl: vi.fn((_p: string, path: string) => `/api/projects/p1/files/${encodeURIComponent(path)}/raw`),
  overwriteFile: vi.fn(),
  getProject: vi.fn(),
}));

/* jsdom has no canvas — stub the 2d context and toBlob. */
const ctxStub: Record<string, unknown> = {
  canvas: { width: 0, height: 0 },
  clearRect: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  scale: vi.fn(),
  translate: vi.fn(),
  rotate: vi.fn(),
  drawImage: vi.fn(),
  fillRect: vi.fn(),
  strokeRect: vi.fn(),
  filter: "none",
  lineWidth: 1,
};

class FakeImage {
  crossOrigin: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 200;
  naturalHeight = 100;
  set src(_v: string) {
    // Fire synchronously so the load state lands inside the act() scope.
    this.onload?.();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useStore.setState({ toasts: [], conversations: [], thread: null, current: null, currentFile: null });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb: BlobCallback) {
    cb(new Blob(["fake"], { type: "image/png" }));
  });
  vi.stubGlobal("Image", FakeImage);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ImageEditor", () => {
  it("renders the editing tools once the image loads", async () => {
    render(<ImageEditor projectId="p1" path="assets/photo.png" name="photo.png" />);

    expect(await screen.findByRole("button", { name: "Rotate right" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rotate left" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Crop" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();
    // Filter presets are shown with translated labels.
    expect(screen.getByRole("button", { name: "Grayscale" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sepia" })).toBeInTheDocument();
  });

  it("applies the edit back over the original file and stays open (no popup)", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    vi.mocked(client.overwriteFile).mockResolvedValue({ ok: true });
    const { container } = render(<ImageEditor projectId="p1" path="assets/photo.png" name="photo.png" onApply={onApply} />);
    await screen.findByRole("button", { name: "Rotate right" });

    // Inline editor: no popup wrapper, no cancel button.
    expect(container.querySelector(".modal")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(client.overwriteFile).toHaveBeenCalled());
    const [pid, path, blob] = vi.mocked(client.overwriteFile).mock.calls[0];
    expect(pid).toBe("p1");
    expect(path).toBe("assets/photo.png");
    expect(blob).toBeInstanceOf(Blob);
    expect(onApply).toHaveBeenCalled();
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
    // Stays open for the next edit — the editor tools are still there.
    expect(screen.getByRole("button", { name: "Rotate right" })).toBeInTheDocument();
  });
});
