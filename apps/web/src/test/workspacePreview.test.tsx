import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ProjectDetail } from "../api/client";
import WorkspaceView from "../components/WorkspaceView";
import { useStore } from "../store/useStore";

vi.mock("../components/Explorer", () => ({ default: () => <div data-testid="explorer" /> }));
vi.mock("../components/EditorPane", () => ({ default: () => <div data-testid="editor-pane" /> }));
vi.mock("../components/PreviewPane", () => ({ default: () => <div data-testid="preview-pane" /> }));
vi.mock("../components/AssistantPanel", () => ({ default: () => <div data-testid="assistant" /> }));
vi.mock("../components/VersionHistoryPanel", () => ({ default: () => null }));
vi.mock("../components/ExportMenu", () => ({ default: () => null }));
vi.mock("../components/DocumentContextMenu", () => ({ default: () => null }));

function detail(format: "markdown" | "html", mainFile: string): ProjectDetail {
  return {
    meta: {
      id: "p1",
      name: "Doc",
      description: "",
      mainFile,
      format,
      archived: false,
      ownerId: "u1",
      tags: [],
      published: false,
      publishedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      stats: null,
    },
    files: [{ path: mainFile, name: mainFile, size: 10, updatedAt: "2026-01-01T00:00:00.000Z" }],
    structure: { format, nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
  };
}

function renderWorkspace() {
  return render(
    <MemoryRouter initialEntries={["/project/p1"]}>
      <Routes>
        <Route path="/project/:id" element={<WorkspaceView />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe("WorkspaceView default tab", () => {
  it("opens HTML documents in Preview by default", () => {
    const current = detail("html", "index.html");
    useStore.setState({
      current,
      currentFile: current.files[0],
      content: "<!doctype html><html><body><h1>CV</h1></body></html>",
      activeDocId: "p1",
      openDocs: [{ id: "p1", name: "Doc", format: "html" }],
      loadProject: vi.fn(async () => true),
      openFile: vi.fn(async () => {}),
      saveStatus: "saved",
      dirty: false,
    });
    renderWorkspace();
    expect(screen.getByRole("button", { name: "Preview" })).toHaveClass("ws-tab-active");
    expect(screen.getByTestId("preview-pane")).toBeInTheDocument();
    expect(screen.queryByTestId("editor-pane")).not.toBeInTheDocument();
  });

  it("opens Markdown documents in Editor by default", () => {
    const current = detail("markdown", "main.md");
    useStore.setState({
      current,
      currentFile: current.files[0],
      content: "# CV",
      activeDocId: "p1",
      openDocs: [{ id: "p1", name: "Doc", format: "markdown" }],
      loadProject: vi.fn(async () => true),
      openFile: vi.fn(async () => {}),
      saveStatus: "saved",
      dirty: false,
    });
    renderWorkspace();
    expect(screen.getByRole("button", { name: "Editor" })).toHaveClass("ws-tab-active");
    expect(screen.getByTestId("editor-pane")).toBeInTheDocument();
  });

  it("opens documents imported from PDF in Preview by default", () => {
    const current = detail("markdown", "main.md");
    current.files.push({ path: "originals/main.pdf", name: "main.pdf", size: 2048, updatedAt: "2026-01-01T00:00:00.000Z" });
    useStore.setState({
      current,
      currentFile: current.files[0],
      content: "# CV",
      activeDocId: "p1",
      openDocs: [{ id: "p1", name: "Doc", format: "markdown" }],
      loadProject: vi.fn(async () => true),
      openFile: vi.fn(async () => {}),
      saveStatus: "saved",
      dirty: false,
    });
    renderWorkspace();
    expect(screen.getByRole("button", { name: "Preview" })).toHaveClass("ws-tab-active");
    expect(screen.getByTestId("preview-pane")).toBeInTheDocument();
  });

  it("opens PDF files in Preview with a disabled Editor tab", () => {
    const current = detail("markdown", "main.md");
    current.files.push({ path: "originals/cv.pdf", name: "cv.pdf", size: 2048, updatedAt: "2026-01-01T00:00:00.000Z" });
    useStore.setState({
      current,
      currentFile: current.files[1],
      content: "",
      activeDocId: "p1",
      openDocs: [{ id: "p1", name: "Doc", format: "markdown" }],
      loadProject: vi.fn(async () => true),
      openFile: vi.fn(async () => {}),
      saveStatus: "saved",
      dirty: false,
    });
    renderWorkspace();
    expect(screen.getByRole("button", { name: "Preview" })).toHaveClass("ws-tab-active");
    expect(screen.getByRole("button", { name: "Editor" })).toBeDisabled();
    expect(screen.getByTestId("preview-pane")).toBeInTheDocument();
  });
});
