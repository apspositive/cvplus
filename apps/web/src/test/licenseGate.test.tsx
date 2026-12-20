import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LicenseGate, { isValidLicenseKey, normalizeLicenseKey } from "../components/LicenseGate";
import { previewScaleFor } from "../components/DocumentPreview";
import { useStore } from "../store/useStore";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  getLicenseStatus: vi.fn(),
  activateLicense: vi.fn(),
  deactivateLicense: vi.fn(),
  retryLicense: vi.fn(),
}));

const VALID_KEY = "SL-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23";

const blocked = {
  gated: true,
  status: "blocked" as const,
  isLicensed: false,
  reason: "This license key is for a different product.",
  license: null,
  serverUrl: "http://127.0.0.1:8788",
  productSlug: "cv-plus",
  keyPersisted: true,
  purchaseUrl: "http://127.0.0.1:8788/#pricing",
  portalUrl: "http://127.0.0.1:8788/license.html",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(client.getLicenseStatus).mockResolvedValue(blocked);
  useStore.setState({ license: blocked, toasts: [] });
});

describe("license key helpers", () => {
  it("normalizes pasted or typed input with or without the SL prefix and separators", () => {
    expect(normalizeLicenseKey("slabcdefghjkmnpqrstvwxyz23")).toBe(VALID_KEY);
    expect(normalizeLicenseKey("abcd efgh jkmn pqrs tvwx yz23")).toBe(VALID_KEY);
    expect(normalizeLicenseKey("  SL-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23  ")).toBe(VALID_KEY);
    expect(isValidLicenseKey(VALID_KEY)).toBe(true);
    expect(isValidLicenseKey("SL-ABCD-EFGH-JKMN-PQRS-TVWX-YZ2I")).toBe(false); // I not allowed
    expect(isValidLicenseKey("SL-ABCD")).toBe(false);
  });

  it("keeps a valid body that starts with S and handles prefixed input", () => {
    const key = "SL-SKMN-PQRT-VWXY-Z234-5678-9ABC";
    expect(normalizeLicenseKey(key)).toBe(key);
    expect(isValidLicenseKey(key)).toBe(true);
    // Normalizing twice is idempotent.
    expect(normalizeLicenseKey(normalizeLicenseKey(key))).toBe(key);
  });
});

describe("LicenseGate", () => {
  it("shows the blocked reason, validates input and activates a valid key", async () => {
    const user = userEvent.setup();
    vi.mocked(client.activateLicense).mockResolvedValue({
      gated: true,
      status: "licensed",
      isLicensed: true,
      reason: null,
      license: { keyHint: "YZ23", productName: "CV Plus", planName: "Lifetime" },
    } as never);

    render(<LicenseGate />);
    expect(await screen.findByText("This license key is for a different product.")).toBeInTheDocument();
    const input = screen.getByLabelText("License key");
    const submit = screen.getByRole("button", { name: "Activate" });

    // Invalid key → inline error, no API call.
    await user.type(input, "nope");
    await user.click(submit);
    expect(await screen.findByText(/Enter a valid license key/)).toBeInTheDocument();
    expect(client.activateLicense).not.toHaveBeenCalled();

    // Valid key → activates (typed character-by-character, then blurred).
    await user.clear(input);
    await user.type(input, VALID_KEY.toLowerCase());
    await user.tab();
    expect((input as HTMLInputElement).value).toBe(VALID_KEY);
    await user.click(submit);
    await waitFor(() => expect(client.activateLicense).toHaveBeenCalledWith(VALID_KEY));
  });

  it("accepts a pasted key", async () => {
    const user = userEvent.setup();
    const key = "SL-SKMN-PQRT-VWXY-Z234-5678-9ABC";
    vi.mocked(client.activateLicense).mockResolvedValue({
      gated: true,
      status: "licensed",
      isLicensed: true,
      reason: null,
      license: { keyHint: "9ABC" },
    } as never);
    render(<LicenseGate />);
    const input = await screen.findByLabelText("License key");
    await user.click(input);
    await user.paste(key);
    await user.tab();
    expect((input as HTMLInputElement).value).toBe(key);
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(client.activateLicense).toHaveBeenCalledWith(key));
  });

  it("surfaces a product mismatch returned by the server", async () => {
    const user = userEvent.setup();
    vi.mocked(client.activateLicense).mockResolvedValue(blocked as never);
    // Keep the gate in blocked state after the post-activation refresh too.
    vi.mocked(client.getLicenseStatus).mockResolvedValue(blocked as never);
    render(<LicenseGate />);
    const input = await screen.findByLabelText("License key");
    await user.type(input, VALID_KEY);
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(client.activateLicense).toHaveBeenCalled());
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((el) => /different product/.test(el.textContent || ""))).toBe(true);
  });

  it("warns when the key is memory-only because secure storage is unavailable", async () => {
    const memoryOnly = { ...blocked, keyPersisted: false };
    useStore.setState({ license: memoryOnly });
    vi.mocked(client.getLicenseStatus).mockResolvedValue(memoryOnly as never);
    render(<LicenseGate />);
    expect(await screen.findByText(/kept only until you quit/i)).toBeInTheDocument();
  });
});

describe("previewScaleFor", () => {
  it("fits an A4 page (794px) into narrow viewports and never enlarges", () => {
    expect(previewScaleFor(390)).toBeCloseTo(390 / 794, 5);
    expect(previewScaleFor(357)).toBeCloseTo(357 / 794, 5);
    expect(previewScaleFor(794)).toBe(1);
    expect(previewScaleFor(1200)).toBe(1);
    expect(previewScaleFor(0)).toBe(1);
  });
});
