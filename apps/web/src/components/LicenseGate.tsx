import { useEffect, useRef, useState } from "react";
import { Button, Icon, Logo } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";

/**
 * Normalise a pasted/typed key to `SL-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`.
 * The user may include or omit the `SL` prefix, separators, or lowercase.
 * Used on blur and on submit — NOT on every keystroke — so an incremental
 * mask can never duplicate the prefix while the body itself starts with
 * `SL` (e.g. `SL-SLAB-...`).
 */
export function normalizeLicenseKey(raw: string): string {
  const compact = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (!compact) return "";
  // A 26-char string starting with SL is ambiguous (prefix + 24 body chars);
  // prefer the prefixed interpretation. Otherwise treat 24 chars as the body.
  const body = /^SL/.test(compact) && compact.length > 24 ? compact.slice(2) : compact;
  const groups = body.slice(0, 24).match(/.{1,4}/g) ?? [];
  return ["SL", ...groups].join("-");
}

export function isValidLicenseKey(raw: string): boolean {
  return /^SL(-[0-9A-HJKMNP-TV-Z]{4}){6}$/.test(raw.trim().toUpperCase());
}

function openExternal(target: "purchase" | "portal", fallbackUrl?: string): void {
  const bridge = typeof window !== "undefined" ? window.cvplus?.licenseOpen : undefined;
  if (bridge) {
    void bridge(target);
    return;
  }
  if (fallbackUrl) window.open(fallbackUrl, "_blank", "noopener");
}

/**
 * Full-window activation gate shown in the desktop app when the license is
 * missing, expired, revoked, in use on another computer or the lease expired.
 * Mirrors Interview Assistant's gate: enter a key, activate, buy a license or
 * open the license portal.
 */
export default function LicenseGate() {
  const license = useStore((s) => s.license);
  const activateLicense = useStore((s) => s.activateLicense);
  const retryLicense = useStore((s) => s.retryLicense);
  const loadLicense = useStore((s) => s.loadLicense);
  const { t } = useI18n();

  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    void loadLicense();
  }, [loadLicense]);

  const status = license?.status ?? "checking";
  const isChecking = status === "checking";
  const isActivating = status === "activating" || busy;
  const isBlocked = status === "blocked";
  const reason = license?.reason || null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const normalized = normalizeLicenseKey(key);
    setKey(normalized);
    if (!isValidLicenseKey(normalized)) {
      setError(t("license.invalid-key"));
      return;
    }
    setBusy(true);
    try {
      const result = await activateLicense(normalized);
      if (!result.isLicensed) {
        setError(result.reason || t("license.activation-failed-reason"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("license.activation-failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="license-gate">
      <div className="license-brand">
        <Logo size={64} />
        <div>
          <h1 className="license-title">{t("license.title")}</h1>
          <p className="license-subtitle">
            {t("license.subtitle")}
          </p>
        </div>
      </div>

      <form className="license-card glass-panel" onSubmit={submit} aria-label={t("license.aria")}>
        {status === "licensed" ? (
          <p className="license-status license-status-ok" role="status">
            <Icon name="check" size={16} />
            <span>{t("license.active")}</span>
          </p>
        ) : isChecking ? (
          <p className="license-status" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>{t("license.checking")}</span>
          </p>
        ) : isActivating ? (
          <p className="license-status" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>{t("license.activating")}</span>
          </p>
        ) : isBlocked && reason ? (
          <p className="license-status license-status-error" role="alert">
            <Icon name="alert" size={16} />
            <span>{reason}</span>
          </p>
        ) : null}

        {status !== "licensed" && (
          <>
            <label className="field">
              <span>{t("license.key")}</span>
              <input
                ref={inputRef}
                className="license-input"
                type="text"
                value={key}
                autoComplete="off"
                spellCheck={false}
                placeholder="SL-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                aria-label={t("license.key")}
                disabled={isActivating || isChecking}
                onChange={(e) => {
                  setKey(e.target.value);
                  setError("");
                }}
                onBlur={() => setKey((prev) => normalizeLicenseKey(prev))}
              />
            </label>

            {error && (
              <p className="form-error" role="alert">
                <Icon name="alert" size={15} />
                <span>{error}</span>
              </p>
            )}

            <div className="license-actions">
              <Button type="submit" variant="primary" disabled={isActivating || isChecking || !key}>
                {isActivating ? t("license.activating-btn") : t("license.activate")}
              </Button>
              {isBlocked && license?.status === "blocked" && (
                <Button type="button" onClick={() => void retryLicense()} disabled={isActivating}>
                  {t("license.retry-check")}
                </Button>
              )}
            </div>
          </>
        )}

        {license?.gated && license.keyPersisted === false && status !== "licensed" && (
          <p className="license-note muted">
            {t("license.memory-only")}
          </p>
        )}

        <div className="license-links">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => openExternal("purchase", license?.purchaseUrl)}
          >
            {t("license.buy")}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => openExternal("portal", license?.portalUrl)}
          >
            {t("license.portal")}
          </button>
        </div>

        {license?.serverUrl && <p className="license-server muted">{t("license.server", { url: license.serverUrl })}</p>}
      </form>
    </div>
  );
}
