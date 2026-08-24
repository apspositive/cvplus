import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { OAuthProviderInfo } from "@cvgood/shared";
import { forgotPassword, getOAuthProviders, oauthStartUrl, resetPassword } from "../api/client";
import { useStore } from "../store/useStore";
import { t } from "../i18n";
import { Button, Logo } from "@cvgood/ui";

const PROVIDER_BRANDS: Record<string, { label: string; icon: string }> = {
  google: { label: "Google", icon: "G" },
  microsoft: { label: "Microsoft", icon: "⊞" },
  apple: { label: "Apple", icon: "" },
};

type View = "login" | "register" | "forgot" | "reset";

/** Login / register card shown to unauthenticated visitors. */
export default function LoginPage() {
  const login = useStore((s) => s.login);
  const register = useStore((s) => s.register);
  const authError = useStore((s) => s.authError);
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [view, setView] = useState<View>(params.get("reset") ? "reset" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [resetToken, setResetToken] = useState(params.get("reset") ?? "");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [devLink, setDevLink] = useState("");
  const [providers, setProviders] = useState<OAuthProviderInfo[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);

  /* Which social providers the server is configured for (best-effort). */
  useEffect(() => {
    let cancelled = false;
    getOAuthProviders()
      .then((r) => {
        if (!cancelled) setProviders(r.providers);
      })
      .catch(() => {
        if (!cancelled) setProviders([]);
      })
      .finally(() => {
        if (!cancelled) setProvidersLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const configured = providers.filter((p) => p.configured);

  const switchView = (next: View) => {
    setError("");
    setInfo("");
    setDevLink("");
    setView(next);
  };

  const submitForgot = async () => {
    setBusy(true);
    setError("");
    setInfo("");
    setDevLink("");
    try {
      const res = await forgotPassword(email);
      setInfo(res.message ?? t("If an account exists for this email, a reset link has been sent."));
      if (res.resetLink) setDevLink(res.resetLink);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Request failed"));
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async () => {
    setError("");
    setInfo("");
    setDevLink("");
    if (newPassword.length < 8) {
      setError(t("Password must be at least 8 characters."));
      return;
    }
    setBusy(true);
    try {
      await resetPassword(resetToken, newPassword);
      // Drop the token from the URL and go back to sign-in.
      navigate("/login", { replace: true });
      setInfo(t("Your password has been reset. You can now sign in."));
      setView("login");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Request failed"));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (view === "forgot") return submitForgot();
    if (view === "reset") return submitReset();
    setError("");
    setInfo("");
    if (view === "register" && password.length < 8) {
      setError(t("Password must be at least 8 characters."));
      return;
    }
    setBusy(true);
    const ok = view === "login" ? await login(email, password) : await register(email, password, name);
    setBusy(false);
    if (ok) navigate("/");
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <Logo size={46} />
          <h1 className="login-title">CVgood</h1>
        </div>
        <p className="login-subtitle">
          {view === "login" && t("Sign in to your document workspace.")}
          {view === "register" && t("Create an account. The very first account becomes an admin.")}
          {view === "forgot" && t("Enter your account email and we'll send you a password reset link.")}
          {view === "reset" && t("Enter the reset token from the email and choose a new password.")}
        </p>

        {/* Social sign-in (visible when at least one provider is configured). */}
        {(view === "login" || view === "register") && configured.length > 0 && (
          <>
            <div className="social-login">
              {configured.map((p) => {
                const brand = PROVIDER_BRANDS[p.id] ?? { label: p.label, icon: "" };
                return (
                  <a
                    key={p.id}
                    className="social-btn"
                    href={oauthStartUrl(p.id, window.location.pathname)}
                    aria-label={t("Continue with {provider}", { provider: p.label })}
                  >
                    {brand.icon && <span className="social-icon">{brand.icon}</span>}
                    <span>{t("Continue with {provider}", { provider: p.label })}</span>
                  </a>
                );
              })}
            </div>
            <div className="login-divider">
              <span>{t("or with email")}</span>
            </div>
          </>
        )}

        {(view === "login" || view === "register") && providersLoaded && configured.length === 0 && (
          <p className="muted login-hint">
            {t(
              "Social sign-in is not configured on this server — use email (see docs/oauth.md to enable Google, Microsoft or Apple)."
            )}
          </p>
        )}

        {(view === "login" || view === "register") && (
          <div className="login-tabs">
            <button
              type="button"
              className={`login-tab ${view === "login" ? "login-tab-active" : ""}`}
              onClick={() => switchView("login")}
            >
              {t("Sign in")}
            </button>
            <button
              type="button"
              className={`login-tab ${view === "register" ? "login-tab-active" : ""}`}
              onClick={() => switchView("register")}
            >
              {t("Register")}
            </button>
          </div>
        )}

        {view === "register" && (
          <label className="field">
            <span>{t("Name")}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Your name")} autoComplete="name" />
          </label>
        )}
        {view !== "forgot" && view !== "reset" && (
          <label className="field">
            <span>{t("Email")}</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </label>
        )}
        {view !== "forgot" && view !== "reset" && (
          <label className="field">
            <span>{t("Password")}</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={view === "register" ? t("At least 8 characters") : "••••••••"}
              autoComplete={view === "login" ? "current-password" : "new-password"}
              required
            />
          </label>
        )}
        {view === "forgot" && (
          <label className="field">
            <span>{t("Email")}</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </label>
        )}
        {view === "reset" && (
          <>
            <label className="field">
              <span>{t("Reset token")}</span>
              <input
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                placeholder={t("Reset token")}
                autoComplete="one-time-code"
                required
              />
            </label>
            <label className="field">
              <span>{t("New password")}</span>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t("At least 8 characters")}
                autoComplete="new-password"
                required
              />
            </label>
          </>
        )}

        {view === "login" && (
          <button type="button" className="link-btn" onClick={() => switchView("forgot")}>
            {t("Forgot password?")}
          </button>
        )}
        {(view === "forgot" || view === "reset") && (
          <button type="button" className="link-btn" onClick={() => switchView("login")}>
            {t("Back to sign in")}
          </button>
        )}

        {error && <p className="error-text">{error}</p>}
        {authError && (view === "login" || view === "register") && <p className="error-text">{authError}</p>}
        {info && <p className="info-text">{info}</p>}
        {devLink && (
          <p className="muted login-hint">
            {t("Reset link (dev only — no mail server is configured):")} <code>{devLink}</code>
          </p>
        )}

        {view === "login" && (
          <Button variant="primary" block type="submit" disabled={busy || !email || !password}>
            {busy ? t("Please wait…") : t("Sign in")}
          </Button>
        )}
        {view === "register" && (
          <Button variant="primary" block type="submit" disabled={busy || !email || !password}>
            {busy ? t("Please wait…") : t("Create account")}
          </Button>
        )}
        {view === "forgot" && (
          <Button variant="primary" block type="submit" disabled={busy || !email}>
            {busy ? t("Please wait…") : t("Request password reset")}
          </Button>
        )}
        {view === "reset" && (
          <Button variant="primary" block type="submit" disabled={busy || !resetToken || !newPassword}>
            {busy ? t("Please wait…") : t("Reset password")}
          </Button>
        )}

        {(view === "login" || view === "register") && (
          <p className="muted login-hint">
            {t(
              "Demo accounts (dev seed): candidate@cvgood.dev / candidate123 · hr@cvgood.dev / hr123456 · admin@cvgood.dev / admin123"
            )}
          </p>
        )}
      </form>
    </div>
  );
}
