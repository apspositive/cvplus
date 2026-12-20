import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import { palettes } from "@cvgood/design-tokens";
import ThemeMenu from "../components/ThemeMenu";
import {
  applyTheme,
  getResolvedTheme,
  getThemePreference,
  setThemePreference,
  systemTheme,
  useTheme,
} from "../theme";
import { mockMatchMedia } from "./setup";

const STORAGE_KEY = "cvgood.theme";

describe("theme module", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("defaults to 'auto' when nothing is stored", () => {
    expect(getThemePreference()).toBe("auto");
  });

  it("resolves 'auto' against the OS preference", () => {
    window.matchMedia = mockMatchMedia({ matches: true }); // light system
    expect(systemTheme()).toBe("light");
    expect(getResolvedTheme()).toBe("light");

    window.matchMedia = mockMatchMedia({ matches: false }); // dark system
    expect(systemTheme()).toBe("dark");
    expect(getResolvedTheme()).toBe("dark");
  });

  it("persists the preference and applies it to <html>", () => {
    setThemePreference("light");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(getResolvedTheme()).toBe("light");

    setThemePreference("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(getResolvedTheme()).toBe("dark");
  });

  it("ignores invalid stored values", () => {
    localStorage.setItem(STORAGE_KEY, "neon");
    expect(getThemePreference()).toBe("auto");
  });

  it("re-renders subscribers when the preference changes", async () => {
    function Probe() {
      const { pref } = useTheme();
      return <span data-testid="probe">{pref}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId("probe")).toHaveTextContent("auto");
    act(() => setThemePreference("dark"));
    expect(screen.getByTestId("probe")).toHaveTextContent("dark");
  });

  it("applyTheme sets data-theme from the stored preference", () => {
    localStorage.setItem(STORAGE_KEY, "light");
    applyTheme();
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("styles.css mirrors the design tokens (drift guard)", () => {
  // Palettes live in the @cvgood/ui package stylesheet (imported by the app).
  const css = readFileSync(
    path.join(process.cwd(), "../../packages/ui/src/styles.css"),
    "utf8",
  );
  const darkBlock = css.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "";
  const lightBlock = css.match(/:root\[data-theme="light"\]\s*\{([^}]*)\}/)?.[1] ?? "";

  it("contains both palettes", () => {
    expect(lightBlock).toContain("--accent");
    expect(darkBlock).toContain("--accent");
  });

  it.each([
    ["dark", darkBlock],
    ["light", lightBlock],
  ] as const)("keeps the %s palette in sync with @cvgood/design-tokens", (name, block) => {
    const p = palettes[name];
    const expectVar = (cssVar: string, value: string) => {
      expect(block, `${cssVar} should be ${value}`).toContain(`${cssVar}: ${value}`);
    };
    expectVar("--bg", p.bg);
    expectVar("--bg-panel", p.panel);
    expectVar("--bg-raised", p.raised);
    expectVar("--bg-hover", p.hover);
    expectVar("--border", p.border);
    expectVar("--text", p.text);
    expectVar("--muted", p.muted);
    expectVar("--accent", p.accent);
    expectVar("--accent-dim", p.accentDim);
    expectVar("--accent-strong", p.accentStrong);
    expectVar("--accent-contrast", p.accentContrast);
    expectVar("--danger", p.danger);
    expectVar("--danger-dim", p.dangerDim);
    expectVar("--success", p.success);
    expectVar("--overlay", p.overlay);
  });

  it("uses distinct named hues (navy dark vs blue-tinted light)", () => {
    expect(palettes.dark.accent.toLowerCase()).not.toBe(palettes.light.accent.toLowerCase());
  });

  it("keeps a warm-blue CV Plus identity (not Interview Assistant teal)", () => {
    expect(palettes.dark.accent.toLowerCase()).toBe("#6cb6ff");
    expect(palettes.light.accent.toLowerCase()).toBe("#1b63b8");
  });
});

describe("ThemeMenu", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders a single toggle and switches light<->dark on click", async () => {
    const user = userEvent.setup();
    render(<ThemeMenu />);
    const toggle = screen.getByRole("button", { name: "Toggle light/dark theme" });
    expect(toggle).toBeInTheDocument();
    // The light/dark picker menu is gone — only the toggle remains.
    expect(screen.queryByRole("menuitemradio")).not.toBeInTheDocument();

    setThemePreference("dark");
    await user.click(toggle); // dark -> light
    expect(document.documentElement.dataset.theme).toBe("light");
    await user.click(toggle); // light -> dark
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
