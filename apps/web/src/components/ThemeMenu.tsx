import { Icon } from "@cvgood/ui";
import { useTheme } from "../theme";
import { useI18n } from "../i18n";

/**
 * Header theme switcher: a single button toggles light<->dark. The preference
 * defaults to "auto" (follow the OS) until the first toggle.
 */
export default function ThemeMenu() {
  const { resolved, setPref } = useTheme();
  const { t } = useI18n();
  const dark = resolved === "dark";

  const toggle = () => setPref(dark ? "light" : "dark");

  return (
    <div className="theme-menu">
      <button
        className="theme-toggle"
        onClick={toggle}
        title={t(dark ? "theme.switch-to-light" : "theme.switch-to-dark")}
        aria-label={t("theme.toggle")}
      >
        <Icon name={dark ? "sun" : "moon"} size={16} />
      </button>
    </div>
  );
}
