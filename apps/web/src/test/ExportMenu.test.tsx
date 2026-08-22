import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ExportMenu from "../components/ExportMenu";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  exportProject: vi.fn(),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe("ExportMenu", () => {
  it("renders the export formats without a preview item when onPreview is absent", async () => {
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" />);
    await user.click(screen.getByRole("button", { name: /Export/ }));

    expect(screen.getByRole("menuitem", { name: "PDF" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "HTML" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Preview before exporting/ })).not.toBeInTheDocument();
  });

  it("offers 'Preview before exporting' and calls onPreview", async () => {
    const user = userEvent.setup();
    const onPreview = vi.fn();
    render(<ExportMenu projectId="p1" onPreview={onPreview} />);
    await user.click(screen.getByRole("button", { name: /Export/ }));
    await user.click(screen.getByRole("menuitem", { name: /Preview before exporting/ }));

    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "Export" })).not.toBeInTheDocument();
  });

  it("persists print options to the shared module (what the preview shows)", async () => {
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" />);
    await user.click(screen.getByRole("button", { name: /Export/ }));

    await user.click(screen.getByLabelText("Print optimized"));
    await user.selectOptions(screen.getByLabelText("Paper"), "letter");
    await user.selectOptions(screen.getByLabelText("Orientation"), "landscape");
    await user.selectOptions(screen.getByLabelText("Fit in"), "2");

    expect(JSON.parse(localStorage.getItem("cvgood.export") ?? "{}")).toMatchObject({
      enabled: true,
      paperSize: "letter",
      orientation: "landscape",
      pages: 2,
    });

    // The exported file uses exactly those options.
    await user.click(screen.getByRole("menuitem", { name: "PDF" }));
    expect(client.exportProject).toHaveBeenCalledWith(
      "p1",
      "pdf",
      expect.objectContaining({ enabled: true, paperSize: "letter", orientation: "landscape", pages: 2 }),
    );
  });
});
