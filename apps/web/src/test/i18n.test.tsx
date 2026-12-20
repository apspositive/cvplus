import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageMenu from "../components/LanguageMenu";
import { en, ru, getLocale, initLocale, interpolate, setLocale, t, useI18n } from "../i18n";

beforeEach(() => {
  localStorage.clear();
  setLocale("en");
});

afterEach(() => {
  setLocale("en");
});

describe("i18n core", () => {
  it("translates to English by default and to Russian after switching", () => {
    expect(getLocale()).toBe("en");
    expect(t("login.sign-in")).toBe("Sign in");
    setLocale("ru");
    expect(getLocale()).toBe("ru");
    expect(t("login.sign-in")).toBe("Войти");
    expect(t("app.nav-catalogue")).toBe("Каталог");
  });

  it("persists the locale in localStorage and exposes it on <html lang>", () => {
    initLocale();
    setLocale("ru");
    expect(localStorage.getItem("cvgood.locale")).toBe("ru");
    expect(document.documentElement.lang).toBe("ru");
    setLocale("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("interpolates {placeholders} and keeps unknown placeholders intact", () => {
    expect(interpolate("Hello {name}, {n} items", { name: "Ann", n: 3 })).toBe("Hello Ann, 3 items");
    expect(interpolate("{missing} stays", {})).toBe("{missing} stays");
    expect(t("catalogue.showing", { shown: 2, total: 5 })).toBe("Showing 2 of 5 projects");
  });

  it("falls back to English, then to the key itself, for missing translations", () => {
    setLocale("ru");
    expect(t("a.key.that.does.not.exist")).toBe("a.key.that.does.not.exist");
    // Every English key is translated in Russian (no partial dictionary slips).
    const missingInRu = Object.keys(en).filter((k) => !(k in ru));
    expect(missingInRu).toEqual([]);
  });

  it("does not define Russian keys that are absent from English", () => {
    const extraInRu = Object.keys(ru).filter((k) => !(k in en));
    expect(extraInRu).toEqual([]);
  });

  it("ignores unknown locales", () => {
    setLocale("xx" as never);
    expect(getLocale()).toBe("en");
  });

  it("re-renders components through useI18n when the locale changes", () => {
    function Probe() {
      const i18n = useI18n();
      return <span data-testid="probe">{i18n.t("app.nav-messages")}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId("probe").textContent).toBe("Messages");
    act(() => setLocale("ru"));
    expect(screen.getByTestId("probe").textContent).toBe("Сообщения");
  });
});

describe("LanguageMenu", () => {
  it("shows the active language and switches to the next one on click", async () => {
    const user = userEvent.setup();
    render(<LanguageMenu />);
    const button = screen.getByRole("button", { name: /Language/ });
    expect(button).toHaveAttribute("data-locale", "en");
    expect(button.textContent).toContain("EN");

    await user.click(button);
    expect(getLocale()).toBe("ru");
    expect(button).toHaveAttribute("data-locale", "ru");
    expect(button.textContent).toContain("RU");
    expect(button.getAttribute("aria-label")).toContain("Русский");

    await user.click(button);
    expect(getLocale()).toBe("en");
  });
});
