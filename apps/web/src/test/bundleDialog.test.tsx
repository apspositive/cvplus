import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BundleImportResult, CloudStatus, ProjectMeta } from "@cvgood/shared";
import BundleDialog from "../components/BundleDialog";
import { useStore } from "../store/useStore";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  logout: vi.fn(),
  listProjects: vi.fn(),
  listTrash: vi.fn(),
  listFolders: vi.fn(),
  getCloudStatus: vi.fn(),
  cloudPush: vi.fn(),
  cloudPull: vi.fn(),
  cloudPushBundle: vi.fn(),
  cloudPullBundle: vi.fn(),
  exportBundle: vi.fn(),
  importBundle: vi.fn(),
  setUnauthorizedHandler: vi.fn(),
}));

const imported: ProjectMeta = {
  id: "new-1",
  name: "Migration CV",
  description: "",
  mainFile: "main.md",
  format: "markdown",
  archived: false,
  ownerId: "u1",
  tags: [],
  published: false,
  publishedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  stats: null,
};

const okResult: BundleImportResult = {
  imported: [imported],
  folders: ["Work"],
  errors: [],
  total: 1,
};

const configuredCloud: CloudStatus = {
  provider: "webdav",
  configured: true,
  location: "https://dav.example.com/cvplus",
  items: [
    { key: "cvplus-bundle-2026-01-01.zip", name: "cvplus-bundle-2026-01-01.zip", size: 2048, updatedAt: "2026-01-01T00:00:00.000Z" },
    { key: "alex-cv.zip", name: "alex-cv.zip", size: 512, updatedAt: "2026-01-02T00:00:00.000Z" },
  ],
};

const unconfiguredCloud: CloudStatus = {
  provider: "local",
  configured: false,
  location: "",
  items: [],
};

function resetStore(overrides: Partial<ReturnType<typeof useStore.getState>> = {}) {
  useStore.setState({
    cloudStatus: null,
    addToast: vi.fn(),
    settingsOpen: false,
    settingsTab: null,
    openSettings: vi.fn(),
    toasts: [],
    ...overrides,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(client.getCloudStatus).mockResolvedValue(unconfiguredCloud);
  vi.mocked(client.listProjects).mockResolvedValue([]);
  vi.mocked(client.listFolders).mockResolvedValue({ folders: [] });
  resetStore();
});

describe("BundleDialog", () => {
  it("exports a migration bundle and reports success via the store", async () => {
    vi.mocked(client.exportBundle).mockResolvedValue({ filename: "cvplus-bundle-x.cvplus.zip", projects: 2, folders: 1 });
    vi.mocked(client.getCloudStatus).mockResolvedValue(unconfiguredCloud);
    const user = userEvent.setup();
    render(<BundleDialog onClose={() => {}} />);
    await user.click(screen.getByRole("button", { name: /Download bundle/ }));
    await waitFor(() => expect(client.exportBundle).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(useStore.getState().addToast).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("cvplus-bundle-x.cvplus.zip"),
      ),
    );
  });

  it("shows an error toast when export fails", async () => {
    vi.mocked(client.exportBundle).mockRejectedValue(new Error("Disk full"));
    vi.mocked(client.getCloudStatus).mockResolvedValue(unconfiguredCloud);
    const user = userEvent.setup();
    render(<BundleDialog onClose={() => {}} />);
    await user.click(screen.getByRole("button", { name: /Download bundle/ }));
    await waitFor(() => expect(useStore.getState().addToast).toHaveBeenCalledWith("error", "Disk full"));
  });

  it("imports a bundle file and displays imported count and folders", async () => {
    vi.mocked(client.getCloudStatus).mockResolvedValue(unconfiguredCloud);
    vi.mocked(client.importBundle).mockResolvedValue(okResult);
    vi.mocked(client.listProjects).mockResolvedValue([]);
    vi.mocked(client.listFolders).mockResolvedValue({ folders: ["Work"] });
    render(<BundleDialog onClose={() => {}} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    const file = new File([new Uint8Array([0x50, 0x4b])], "my.cvplus.zip", { type: "application/zip" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(client.importBundle).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("status")).toHaveTextContent(/Imported 1 document/);
    expect(screen.getByRole("status")).toHaveTextContent(/1 folder/);
    expect(client.listProjects).toHaveBeenCalled();
    expect(client.listFolders).toHaveBeenCalled();
  });

  it("shows per-project import errors", async () => {
    vi.mocked(client.getCloudStatus).mockResolvedValue(unconfiguredCloud);
    vi.mocked(client.importBundle).mockResolvedValue({
      imported: [imported],
      folders: [],
      errors: [{ project: "Broken Doc", error: "unsafe file path in bundle" }],
      total: 2,
    });
    render(<BundleDialog onClose={() => {}} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "b.zip")] } });
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/1 item\(s\) could not be imported/);
    expect(status).toHaveTextContent(/Broken Doc/);
    expect(status).toHaveTextContent(/unsafe file path in bundle/);
  });

  it("shows cloud not-configured state with a Settings button opening the Cloud tab", async () => {
    vi.mocked(client.getCloudStatus).mockResolvedValue(unconfiguredCloud);
    const openSettings = vi.fn();
    resetStore({ openSettings });
    const user = userEvent.setup();
    render(<BundleDialog onClose={() => {}} />);
    await waitFor(() => expect(client.getCloudStatus).toHaveBeenCalled());
    expect(await screen.findByText(/Cloud storage is not configured yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(openSettings).toHaveBeenCalledWith("cloud");
  });

  it("lists only bundle items in cloud storage and restores the chosen one", async () => {
    vi.mocked(client.getCloudStatus).mockResolvedValue(configuredCloud);
    vi.mocked(client.cloudPullBundle).mockResolvedValue(okResult);
    vi.mocked(client.listProjects).mockResolvedValue([]);
    vi.mocked(client.listFolders).mockResolvedValue({ folders: ["Work"] });
    const user = userEvent.setup();
    render(<BundleDialog onClose={() => {}} />);
    expect(await screen.findByText("cvplus-bundle-2026-01-01.zip")).toBeTruthy();
    // Single-document archive is not listed as a restorable bundle.
    expect(screen.queryByText("alex-cv.zip")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Restore from cloud bundle/ }));
    await waitFor(() => expect(client.cloudPullBundle).toHaveBeenCalledWith("cvplus-bundle-2026-01-01.zip"));
    expect(await screen.findByRole("status")).toHaveTextContent(/Imported 1 document/);
  });

  it("backs up the whole workspace bundle to cloud storage", async () => {
    vi.mocked(client.getCloudStatus).mockResolvedValue(configuredCloud);
    vi.mocked(client.cloudPushBundle).mockResolvedValue({ key: "cvplus-bundle-2026-12-20", projects: 3, folders: 2, size: 1024 });
    const user = userEvent.setup();
    render(<BundleDialog onClose={() => {}} />);
    await user.click(await screen.findByRole("button", { name: /Back up bundle to cloud/ }));
    await waitFor(() => expect(client.cloudPushBundle).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(useStore.getState().addToast).toHaveBeenCalledWith("success", expect.stringContaining("3")),
    );
    await waitFor(() => expect(useStore.getState().addToast).toHaveBeenCalledWith("success", expect.stringContaining("3")));
  });

  it("shows an error toast when cloud restore fails", async () => {
    vi.mocked(client.getCloudStatus).mockResolvedValue(configuredCloud);
    vi.mocked(client.cloudPullBundle).mockRejectedValue(new Error("WebDAV 401 Unauthorized"));
    const user = userEvent.setup();
    render(<BundleDialog onClose={() => {}} />);
    await user.click(await screen.findByRole("button", { name: /Restore from cloud bundle/ }));
    await waitFor(() =>
      expect(useStore.getState().addToast).toHaveBeenCalledWith("error", "WebDAV 401 Unauthorized"),
    );
  });
});
