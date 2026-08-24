import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ExportMenu from "../components/ExportMenu";
import * as client from "../api/client";
import * as print from "../print";
import { useStore } from "../store/useStore";

vi.mock("../api/client", () => ({
  exportProject: vi.fn(),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

vi.mock("../print", () => ({
  printProject: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe("ExportMenu", () => {
  it("renders the export formats from the dropdown", async () => {
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" />);
    await user.click(screen.getByRole("button", { name: /Export/ }));

    expect(screen.getByRole("menuitem", { name: "PDF" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "HTML" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "JSON" })).toBeInTheDocument();
    // No "preview from export" item anymore — the Preview tab is separate.
    expect(screen.queryByRole("menuitem", { name: /Preview before exporting/ })).not.toBeInTheDocument();
  });

  it("renders the trigger as a tab segment in the workspace variant", async () => {
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" variant="tab" />);
    const trigger = screen.getByRole("button", { name: /Export/ });
    expect(trigger.className).toContain("ws-tab");

    await user.click(trigger);
    expect(screen.getByRole("menuitem", { name: "PDF" })).toBeInTheDocument();
  });

  it("applies the saved print options (edited on the preview page) to the export", async () => {
    // Print options are edited on the preview page; the export menu still
    // applies whatever is currently saved in the shared module.
    localStorage.setItem(
      "cvgood.export",
      JSON.stringify({ enabled: true, paperSize: "letter", orientation: "landscape", pages: 2 }),
    );
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" />);
    await user.click(screen.getByRole("button", { name: /Export/ }));

    await user.click(screen.getByRole("menuitem", { name: "PDF" }));
    expect(client.exportProject).toHaveBeenCalledWith(
      "p1",
      "pdf",
      expect.objectContaining({ enabled: true, paperSize: "letter", orientation: "landscape", pages: 2 }),
    );
  });

  it("keeps print options and the CV template out of the export menu (both live on the preview)", async () => {
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" />);
    await user.click(screen.getByRole("button", { name: /Export/ }));

    // The template and the print options are edited in the preview toolbar —
    // the export dropdown only lists the formats.
    expect(screen.queryByText("Template")).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitemradio", { name: /Classic/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitemradio", { name: /None — app layout/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Print optimized")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Paper")).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "PDF" })).toBeInTheDocument();
  });

  it("prints the document from the dropdown", async () => {
    vi.mocked(print.printProject).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" />);
    await user.click(screen.getByRole("button", { name: /Export/ }));

    await user.click(screen.getByRole("menuitem", { name: /🖨/ }));
    await waitFor(() => expect(print.printProject).toHaveBeenCalledWith("p1"));
  });

  it("toasts when printing fails", async () => {
    vi.mocked(print.printProject).mockRejectedValue(new Error("Converter unreachable"));
    const user = userEvent.setup();
    render(<ExportMenu projectId="p1" />);
    await user.click(screen.getByRole("button", { name: /Export/ }));

    await user.click(screen.getByRole("menuitem", { name: /🖨/ }));
    await waitFor(() => {
      const toasts = useStore.getState().toasts;
      expect(toasts.some((toast) => toast.kind === "error" && toast.text.includes("Converter unreachable"))).toBe(true);
    });
  });
});
