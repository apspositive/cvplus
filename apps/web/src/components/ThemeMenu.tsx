import { useTheme } from "../theme";
import { t } from "../i18n";

/**
 * Header theme switcher: a single button toggles light<->dark. The preference
 * defaults to "auto" (follow the OS) until the first toggle.
 */
export default function ThemeMenu() {
  const { resolved, setPref } = useTheme();
  const icon = resolved === "dark" ? "☾" : "☀";

  const toggle = () => setPref(resolved === "dark" ? "light" : "dark");

  return (
    <div className="theme-menu">
      <button
        className="theme-toggle"
        onClick={toggle}
        title={t("Switch to {theme} theme", { theme: resolved === "dark" ? t("light") : t("dark") })}
        aria-label={t("Toggle light/dark theme")}
      >
        {icon}
      </button>
    </div>
  );
}
