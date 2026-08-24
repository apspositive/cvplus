import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { setLocale, t, useLocale } from "../i18n";

/** A plain `t()` caller with no locale subscription of its own. */
function Probe() {
  return <button>{t("Save")}</button>;
}

/**
 * Mirrors how `App` wires the locale: the shell subscribes with `useLocale()`
 * and constructs its children inline, so a locale change cascades a fresh
 * element tree down to the plain `t()` callers.
 */
function Shell() {
  useLocale();
  return <Probe />;
}

describe("locale re-render", () => {
  beforeEach(() => setLocale("en"));
  afterEach(() => setLocale("en"));

  it("re-renders plain t() callers when the locale changes", () => {
    render(<Shell />);

    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();

    act(() => setLocale("de"));

    // Probe translated even though it never subscribed to the locale itself.
    expect(screen.getByRole("button", { name: "Speichern" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("does not translate without a subscribed ancestor (the bug this guards against)", () => {
    render(<Probe />);

    act(() => setLocale("de"));

    // No subscription anywhere above Probe → it stays on the stale string.
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });
});
