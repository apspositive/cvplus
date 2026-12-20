import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { AiProviderInfo, AiSettingsPublic } from "@cvgood/shared";
import SettingsModal from "../components/SettingsModal";
import { useStore } from "../store/useStore";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  getAiProviders: vi.fn(),
  putAiSettings: vi.fn(),
  testAiConnection: vi.fn(),
  getBrowserStatus: vi.fn(),
  installBrowserChromium: vi.fn(),
  openBrowserForSignIn: vi.fn(),
  getCloudStatus: vi.fn(),
  cloudPush: vi.fn(),
  cloudPull: vi.fn(),
  getLicenseStatus: vi.fn(async () => ({ gated: false, status: "licensed", isLicensed: true, reason: null })),
  activateLicense: vi.fn(),
  deactivateLicense: vi.fn(),
  retryLicense: vi.fn(),
}));

const provider = (over: Partial<AiProviderInfo> & { id: AiProviderInfo["id"]; name: string }): AiProviderInfo => ({
  description: "",
  requiresKey: false,
  configured: true,
  defaultModel: "",
  supportsStreaming: true,
  ...over,
});

const providers: AiProviderInfo[] = [
  provider({ id: "internal", name: "Internal (offline)", category: "internal" }),
  provider({
    id: "deepseek",
    name: "DeepSeek API",
    category: "hosted",
    requiresKey: true,
    configured: false,
    defaultModel: "deepseek-chat",
    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
  }),
  provider({
    id: "gemini",
    name: "Google Gemini API",
    category: "hosted",
    requiresKey: true,
    configured: false,
    defaultModel: "gemini-2.5-flash",
    suggestedModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
    apiKeyLabel: "Google Gemini API key",
  }),
  provider({
    id: "openai",
    name: "OpenAI API",
    category: "hosted",
    requiresKey: true,
    configured: false,
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4o"],
  }),
  provider({
    id: "ollama",
    name: "Ollama (local)",
    category: "local",
    localOrCustom: true,
    defaultModel: "llama3.2",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
  }),
  provider({ id: "custom", name: "Custom OpenAI-compatible", category: "local", localOrCustom: true }),
  provider({
    id: "browser",
    name: "Browser (Gemini web)",
    category: "browser",
    isBrowser: true,
    defaultModel: "gemini-web",
    supportsImage: true,
  }),
];

const publicSettings: AiSettingsPublic = {
  activeProvider: "internal",
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", apiKeySet: false },
  gemini: { model: "gemini-2.5-flash", apiKeySet: false },
  providers,
  providerConfigs: {
    gemini: { baseUrl: "", model: "gemini-2.5-flash", apiKeySet: false },
    browser: { baseUrl: "", model: "gemini-web", apiKeySet: false },
  },
  browser: { chatUrl: "https://gemini.google.com/app", automation: true, background: true, includeImage: true, autoOpen: false, executablePath: "" },
  customSystemPrompt: "",
  defaultSystemPrompt: "Built-in prompt",
};

let storeSave: Mock;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(client.getAiProviders).mockResolvedValue(publicSettings);
  vi.mocked(client.putAiSettings).mockResolvedValue(publicSettings);
  vi.mocked(client.testAiConnection).mockResolvedValue({ ok: true, reply: "OK", provider: "browser" });
  vi.mocked(client.getBrowserStatus).mockResolvedValue({
    available: true,
    name: "Google Chrome",
    path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    managed: false,
  });
  vi.mocked(client.installBrowserChromium).mockResolvedValue({
    ok: true,
    message: "Chromium installed: /managed/Chromium",
    status: { available: true, name: "Playwright Chromium", path: "/managed/Chromium", managed: true },
  });
  storeSave = vi.fn(async () => {});
  useStore.setState({
    aiSettings: publicSettings,
    cloudStatus: null,
    settingsOpen: true,
    loadAiSettings: vi.fn(async () => {}),
    loadCloudStatus: vi.fn(async () => {}),
    saveAiSettings: storeSave,
    closeSettings: vi.fn(),
  });
});

function renderSettings() {
  return render(
    <MemoryRouter>
      <SettingsModal />
    </MemoryRouter>,
  );
}

describe("Settings → Model & AI (Interview Assistant provider set)", () => {
  it("shows grouped providers including Google Gemini API and Browser (Gemini web)", async () => {
    const user = userEvent.setup();
    renderSettings();
    const picker = screen.getByLabelText("Provider") as HTMLSelectElement;
    expect(picker.value).toBe("internal");

    const hosted = picker.querySelector('optgroup[label="Hosted APIs"]');
    expect(hosted?.textContent).toContain("DeepSeek API");
    expect(hosted?.textContent).toContain("Google Gemini API");
    expect(hosted?.textContent).toContain("OpenAI API");
    const local = picker.querySelector('optgroup[label="Local / custom"]');
    expect(local?.textContent).toContain("Ollama (local)");
    expect(local?.textContent).toContain("Custom OpenAI-compatible");
    const browserGroup = picker.querySelector('optgroup[label="Browser"]');
    expect(browserGroup?.textContent).toContain("Browser (Gemini web)");

    // Selecting Google Gemini API exposes its key, model list and key link.
    await user.selectOptions(picker, "gemini");
    expect(screen.getByLabelText("Google Gemini API key")).toBeInTheDocument();
    expect((screen.getByLabelText("Model") as HTMLInputElement).value).toBe("gemini-2.5-flash");
    const suggested = screen.getByLabelText("Suggested models") as HTMLSelectElement;
    expect([...suggested.options].map((o) => o.value)).toEqual(
      expect.arrayContaining(["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"]),
    );
    expect(screen.getByRole("link", { name: "Get a Gemini API key" })).toHaveAttribute(
      "href",
      "https://aistudio.google.com/app/apikey",
    );
  });

  it("configures Browser (Gemini web) — chat URL, automation, test and sign-in", async () => {
    const user = userEvent.setup();
    vi.mocked(client.openBrowserForSignIn).mockResolvedValue({ ok: true, message: "Chrome opened." });
    renderSettings();

    await user.selectOptions(screen.getByLabelText("Provider"), "browser");
    expect((screen.getByLabelText("Chat URL") as HTMLInputElement).value).toBe("https://gemini.google.com/app");
    expect(screen.getByRole("checkbox", { name: /Automate Gemini web/ })).toBeChecked();
    expect(screen.queryByLabelText("API key")).not.toBeInTheDocument();
    // Chromium discovery/install mirrors Interview Assistant.
    expect(await screen.findByText(/Google Chrome ready/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Install Chromium" }));
    await waitFor(() => expect(client.installBrowserChromium).toHaveBeenCalled());
    expect(await screen.findByText(/Chromium installed/)).toBeInTheDocument();
    expect(await screen.findByText(/Playwright Chromium ready \(managed\)/)).toBeInTheDocument();

    // Test browser uses the /ai/test round-trip for the browser provider.
    await user.click(screen.getByRole("button", { name: "Test browser" }));
    await waitFor(() => expect(client.testAiConnection).toHaveBeenCalledWith({ provider: "browser", model: "gemini-web" }));
    expect(await screen.findByText(/Connection OK/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open to sign in" }));
    await waitFor(() => expect(client.openBrowserForSignIn).toHaveBeenCalled());
    expect(await screen.findByText("Chrome opened.")).toBeInTheDocument();

    // Saving includes browser settings.
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(storeSave).toHaveBeenCalled());
    const saved = storeSave.mock.calls[storeSave.mock.calls.length - 1][0];
    expect(saved.browser).toMatchObject({ chatUrl: "https://gemini.google.com/app", automation: true });
  });

  it("shows Base URL only for local/custom providers", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.selectOptions(screen.getByLabelText("Provider"), "gemini");
    expect(screen.queryByLabelText("Base URL")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Provider"), "ollama");
    expect((screen.getByLabelText("Base URL") as HTMLInputElement).value).toContain("127.0.0.1:11434");
  });
});
