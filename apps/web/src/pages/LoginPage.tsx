import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { OAuthProviderInfo } from "@cvgood/shared";
import { getOAuthProviders, oauthStartUrl } from "../api/client";
import { useStore } from "../store/useStore";
import { Button, Logo } from "@cvgood/ui";

const PROVIDER_BRANDS: Record<string, { label: string; icon: string }> = {
  google: { label: "Google", icon: "G" },
  microsoft: { label: "Microsoft", icon: "⊞" },
  apple: { label: "Apple", icon: "" },
};

/** Login / register card shown to unauthenticated visitors. */
export default function LoginPage() {
  const login = useStore((s) => s.login);
  const register = useStore((s) => s.register);
  const navigate = useNavigate();

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (mode === "register" && password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    const ok = mode === "login" ? await login(email, password) : await register(email, password, name);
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
          {mode === "login"
            ? "Sign in to your document workspace."
            : "Create an account. The very first account becomes an admin."}
        </p>

        {/* Social sign-in (visible when at least one provider is configured). */}
        {configured.length > 0 && (
          <>
            <div className="social-login">
              {configured.map((p) => {
                const brand = PROVIDER_BRANDS[p.id] ?? { label: p.label, icon: "" };
                return (
                  <a
                    key={p.id}
                    className="social-btn"
                    href={oauthStartUrl(p.id, window.location.pathname)}
                    aria-label={`Continue with ${p.label}`}
                  >
                    {brand.icon && <span className="social-icon">{brand.icon}</span>}
                    <span>Continue with {p.label}</span>
                  </a>
                );
              })}
            </div>
            <div className="login-divider">
              <span>or with email</span>
            </div>
          </>
        )}

        {providersLoaded && configured.length === 0 && (
          <p className="muted login-hint">
            Social sign-in is not configured on this server — use email (see docs/oauth.md to enable Google,
            Microsoft or Apple).
          </p>
        )}

        <div className="login-tabs">
          <button
            type="button"
            className={`login-tab ${mode === "login" ? "login-tab-active" : ""}`}
            onClick={() => setMode("login")}
          >
            Sign in
          </button>
          <button
            type="button"
            className={`login-tab ${mode === "register" ? "login-tab-active" : ""}`}
            onClick={() => setMode("register")}
          >
            Register
          </button>
        </div>

        {mode === "register" && (
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" />
          </label>
        )}
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            required
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === "register" ? "At least 8 characters" : "••••••••"}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
          />
        </label>

        {error && <p className="error-text">{error}</p>}

        <Button variant="primary" block type="submit" disabled={busy || !email || !password}>
          {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
        </Button>

        <p className="muted login-hint">
          Demo accounts (dev seed): candidate@cvgood.dev / candidate123 · hr@cvgood.dev / hr123456 ·
          admin@cvgood.dev / admin123
        </p>
      </form>
    </div>
  );
}
