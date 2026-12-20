import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { DemoAccount, OAuthProviderInfo } from "@cvgood/shared";
import { getDemoAccounts, getOAuthProviders, oauthStartUrl } from "../api/client";
import { useStore } from "../store/useStore";
import { Button, Icon, Logo } from "@cvgood/ui";
import { useI18n } from "../i18n";

const PROVIDER_BRANDS: Record<string, { label: string; icon: string }> = {
  google: { label: "Google", icon: "G" },
  microsoft: { label: "Microsoft", icon: "⊞" },
  apple: { label: "Apple", icon: "" },
};

/** Login / register card shown to unauthenticated visitors. */
export default function LoginPage() {
  const login = useStore((s) => s.login);
  const register = useStore((s) => s.register);
  const authError = useStore((s) => s.authError);
  const clearAuthError = useStore((s) => s.clearAuthError);
  const navigate = useNavigate();
  const { t } = useI18n();

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [providers, setProviders] = useState<OAuthProviderInfo[]>([]);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);

  /* Which social providers the server is configured for (best-effort). */
  useEffect(() => {
    let cancelled = false;
    getOAuthProviders()
      .then((r) => {
        if (!cancelled) setProviders(r.providers);
      })
      .catch(() => {
        if (!cancelled) setProviders([]);
      });
    getDemoAccounts()
      .then((r) => {
        if (!cancelled) setDemoAccounts(r.accounts);
      })
      .catch(() => {
        if (!cancelled) setDemoAccounts([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const configured = providers.filter((p) => p.configured);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    clearAuthError();
    if (mode === "register" && password.length < 8) {
      setError(t("login.password-short"));
      return;
    }
    setBusy(true);
    const ok = mode === "login" ? await login(email, password) : await register(email, password, name);
    setBusy(false);
    if (ok) navigate("/");
  };

  /** One-click sign-in for a demo account. */
  const signInDemo = async (account: DemoAccount) => {
    setError("");
    clearAuthError();
    setEmail(account.email);
    setPassword(account.password);
    setMode("login");
    setBusy(true);
    const ok = await login(account.email, account.password);
    setBusy(false);
    if (ok) navigate("/");
    else setError(t("login.demo-failed", { role: account.role }));
  };

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setError("");
    clearAuthError();
  };

  const shownError = error || authError;

  return (
    <div className="login-wrap">
      <form className="login-card glass-panel" onSubmit={submit}>
        <div className="login-brand">
          <Logo size={48} />
          <div className="login-brand-text">
            <h1 className="login-title">CV Plus</h1>
            <p className="login-tagline">{t("login.tagline")}</p>
          </div>
        </div>
        <p className="login-subtitle">
          {mode === "login" ? t("login.subtitle-login") : t("login.subtitle-register")}
        </p>

        <div className="login-tabs" role="tablist" aria-label={t("login.tabs-aria")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`login-tab ${mode === "login" ? "login-tab-active" : ""}`}
            onClick={() => switchMode("login")}
          >
            {t("login.sign-in")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={`login-tab ${mode === "register" ? "login-tab-active" : ""}`}
            onClick={() => switchMode("register")}
          >
            {t("login.register")}
          </button>
        </div>

        <div className="login-fields">
          {mode === "register" && (
            <label className="field">
              <span>{t("login.name")}</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("login.name-placeholder")}
                autoComplete="name"
              />
            </label>
          )}
          <label className="field">
            <span>{t("login.email")}</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("login.email-placeholder")}
              autoComplete="email"
              required
            />
          </label>
          <label className="field">
            <span>{t("login.password")}</span>
            <div className="password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? t("login.password-placeholder-register") : "••••••••"}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                title={showPassword ? t("login.hide-password") : t("login.show-password")}
                aria-label={showPassword ? t("login.hide-password") : t("login.show-password")}
                aria-pressed={showPassword}
              >
                <Icon name={showPassword ? "eye-off" : "eye"} size={16} />
              </button>
            </div>
          </label>
        </div>

        {shownError && (
          <p className="form-error" role="alert">
            <Icon name="alert" size={15} />
            <span>{shownError}</span>
          </p>
        )}

        <Button
          variant="primary"
          block
          type="submit"
          className="login-submit"
          disabled={busy || !email || !password}
        >
          {busy ? t("login.please-wait") : mode === "login" ? t("login.sign-in") : t("login.create-account")}
        </Button>

        {/* Social sign-in: only render when at least one provider is configured. */}
        {configured.length > 0 && (
          <div className="login-social">
            <div className="login-divider">
              <span>{t("login.or-continue-with")}</span>
            </div>
            <div className="social-login">
              {configured.map((p) => {
                const brand = PROVIDER_BRANDS[p.id] ?? { label: p.label, icon: "" };
                return (
                  <a
                    key={p.id}
                    className="social-btn"
                    href={oauthStartUrl(p.id, window.location.pathname)}
                    aria-label={t("login.continue-with", { provider: p.label })}
                  >
                    {brand.icon ? <span className="social-icon">{brand.icon}</span> : <Icon name="globe" size={16} />}
                    <span>{t("login.continue-with", { provider: p.label })}</span>
                  </a>
                );
              })}
            </div>
          </div>
        )}

        {demoAccounts.length > 0 && (
          <section className="demo-accounts" aria-label={t("login.demo-accounts")}>
            <div className="demo-head">
              <span className="section-title">{t("login.demo-accounts")}</span>
              <span className="muted demo-head-hint">{t("login.demo-click")}</span>
            </div>
            <div className="demo-grid">
              {demoAccounts.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  className="demo-btn"
                  disabled={busy}
                  onClick={() => void signInDemo(account)}
                  title={t("login.demo-sign-in-as", { name: account.name, email: account.email })}
                >
                  <span className="demo-btn-content">
                    <span className="demo-btn-head">
                      <span className={`badge badge-role role-${account.role}`}>{account.role}</span>
                      <span className="demo-name">{account.name}</span>
                    </span>
                    <span className="demo-creds">
                      {account.email} · {account.password}
                    </span>
                  </span>
                  <Icon name="chevron-right" size={15} className="demo-btn-arrow" />
                </button>
              ))}
            </div>
          </section>
        )}
      </form>
    </div>
  );
}
