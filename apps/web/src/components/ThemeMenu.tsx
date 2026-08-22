import { useTheme } from "../theme";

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
        title={`Switch to ${resolved === "dark" ? "light" : "dark"} theme`}
        aria-label="Toggle light/dark theme"
      >
        {icon}
      </button>
    </div>
  );
}
