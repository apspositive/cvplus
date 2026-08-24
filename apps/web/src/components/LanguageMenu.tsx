import { useState } from "react";
import { LANGUAGES, setLocale, useLocale } from "../i18n";
import { t } from "../i18n";

/** Header language switcher: pick the UI locale (persisted). */
export default function LanguageMenu() {
  const locale = useLocale();
  const [open, setOpen] = useState(false);

  const current = LANGUAGES.find((l) => l.code === locale);

  return (
    <div className="menu-wrap">
      <button
        className="lang-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("Language")}
        aria-label={t("Language")}
      >
        <span className="lang-code">{current?.code.toUpperCase()}</span>
        <span className="preview-skin-caret">▾</span>
      </button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div className="menu menu-right" role="menu" aria-label={t("Language")}>
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                className={`menu-item ${locale === l.code ? "menu-item-active" : ""}`}
                role="menuitemradio"
                aria-checked={locale === l.code}
                onClick={() => {
                  setLocale(l.code);
                  setOpen(false);
                }}
              >
                {l.name}
                {locale === l.code && <span className="menu-check">✓</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
