import { Icon } from "@cvgood/ui";
import { LOCALES, getLocaleInfo, useI18n } from "../i18n";

/**
 * Header language switcher: a compact button showing the current language
 * (e.g. "EN") that cycles to the next available locale, with an accessible
 * label naming the language and a tooltip listing the target.
 */
export default function LanguageMenu() {
  const { locale, setLocale, t } = useI18n();
  const info = getLocaleInfo(locale);
  const index = LOCALES.findIndex((l) => l.id === locale);
  const next = LOCALES[(index + 1) % LOCALES.length];

  return (
    <div className="theme-menu language-menu">
      <button
        className="theme-toggle language-toggle"
        onClick={() => setLocale(next.id)}
        title={`${t("language.choose")}: ${next.native}`}
        aria-label={`${t("language.label")}: ${info.native}`}
        data-locale={locale}
      >
        <Icon name="globe" size={13} />
        <span className="language-code">{info.short}</span>
      </button>
    </div>
  );
}
