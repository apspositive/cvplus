import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import CatalogueView from "./components/CatalogueView";
import WorkspaceView from "./components/WorkspaceView";
import SettingsModal from "./components/SettingsModal";
import ConfirmDialog from "./components/ConfirmDialog";
import ToastContainer from "./components/Toast";
import LoginPage from "./pages/LoginPage";
import HRSearchPage from "./pages/HRSearchPage";
import MessagesPage from "./pages/MessagesPage";
import ProfileDialog from "./components/ProfileDialog";
import ThemeMenu from "./components/ThemeMenu";
import LanguageMenu from "./components/LanguageMenu";
import QuickSelectMenu from "./components/QuickSelectMenu";
import ShareDialog from "./components/ShareDialog";
import MoveToFolderDialog from "./components/MoveToFolderDialog";
import SharePage from "./components/SharePage";
import LicenseGate from "./components/LicenseGate";
import { Badge, Icon, Logo } from "@cvgood/ui";
import { setUnauthorizedHandler } from "./api/client";
import { useStore } from "./store/useStore";
import { useI18n } from "./i18n";

/** Global shell: auth guard, header with role-aware nav, routes, modals. */
export default function App() {
  const user = useStore((s) => s.user);
  const authLoaded = useStore((s) => s.authLoaded);
  const loadMe = useStore((s) => s.loadMe);
  const logout = useStore((s) => s.logout);
  const conversations = useStore((s) => s.conversations);
  const loadConversations = useStore((s) => s.loadConversations);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const openSettings = useStore((s) => s.openSettings);
  const addToast = useStore((s) => s.addToast);
  const current = useStore((s) => s.current);
  const license = useStore((s) => s.license);
  const loadLicense = useStore((s) => s.loadLicense);
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();

  const [profileOpen, setProfileOpen] = useState(false);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);

  /* Close the account dropdown whenever the route changes. */
  useEffect(() => {
    setProfileOpen(false);
  }, [location.pathname]);

  /* Restore the session on first load. */
  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  /* Desktop builds: check the license before anything else loads. */
  useEffect(() => {
    void loadLicense();
  }, [loadLicense]);

  /* When a session dies mid-use, bounce to the login page. */
  useEffect(() => {
    setUnauthorizedHandler(() => {
      useStore.setState({ user: null, authLoaded: true, conversations: [], thread: null });
      navigate("/login", { replace: true });
    });
    return () => setUnauthorizedHandler(null);
  }, [navigate]);

  /* Load conversations for the header badge while signed in. */
  useEffect(() => {
    if (user) void loadConversations();
  }, [user, loadConversations]);

  /* Surface export-time converter warnings (e.g. the PDF fallback could not
     embed images / exact styling) instead of silently shipping a lossy file. */
  useEffect(() => {
    const onWarning = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail.trim()) {
        addToast("info", t("app.export-note", { detail }));
      }
    };
    window.addEventListener("cvplus:export-warning", onWarning);
    return () => window.removeEventListener("cvplus:export-warning", onWarning);
  }, [addToast]);

  const unreadTotal = useMemo(() => conversations.reduce((acc, c) => acc + c.unread, 0), [conversations]);
  const isHr = user?.role === "hr" || user?.role === "admin";
  const onLogin = location.pathname === "/login";
  // Public read-only share links (/share/:token) work without signing in.
  const onShare = location.pathname.startsWith("/share/");

  if (!authLoaded) {
    return (
      <div className="pane-empty app-loading">
        <p>{t("app.loading")}</p>
      </div>
    );
  }

  /* Desktop license gate: shown before login whenever the app is license-gated
     and no active license is present (public share links stay reachable). */
  if (license?.gated && !license.isLicensed && !onShare) {
    return (
      <div className="app">
        <main className="app-main">
          <LicenseGate />
        </main>
      </div>
    );
  }

  /* Authentication gate: every page except /login and public share links requires a session. */
  if (!user && !onLogin && !onShare) {
    return <Navigate to="/login" replace />;
  }
  if (user && onLogin) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="app">
      <header className="app-header">
        <Link to="/" className="app-brand">
          <Logo size={22} />
          <span>{t("app.brand")}</span>
        </Link>
        <span className="app-tagline">{t("app.tagline")}</span>
        {user && (
          <nav className="app-nav" aria-label={t("app.nav-aria")}>
            <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? "nav-link-active" : ""}`}>
              {t("app.nav-catalogue")}
            </NavLink>
            {isHr && (
              <NavLink
                to="/hr/candidates"
                className={({ isActive }) => `nav-link ${isActive ? "nav-link-active" : ""}`}
              >
                {t("app.nav-hr")}
              </NavLink>
            )}
            <NavLink
              to="/messages"
              className={({ isActive }) => `nav-link ${isActive ? "nav-link-active" : ""}`}
            >
              {t("app.nav-messages")}
              {unreadTotal > 0 && <span className="badge badge-unread">{unreadTotal}</span>}
            </NavLink>
          </nav>
        )}
        <div className="app-header-actions">
          {user && <QuickSelectMenu />}
          <LanguageMenu />
          <ThemeMenu />
          {user && (
            <button
              className="icon-btn header-icon-btn"
              onClick={() => openSettings()}
              title={t("app.settings")}
              aria-label={t("app.settings")}
            >
              <Icon name="settings" size={17} />
            </button>
          )}
          {user && (
            <div className="user-menu">
              <button
                className="user-chip"
                onClick={() => setProfileOpen((v) => !v)}
                title={t("app.account-menu")}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
              >
                <span className="user-name">{user.name}</span>
                <Badge variant="role" role={user.role}>
                  {user.role}
                </Badge>
              </button>
              {profileOpen && (
                <>
                  <div className="menu-backdrop" onClick={() => setProfileOpen(false)} />
                  <div className="menu menu-right" role="menu" aria-label={t("app.account-menu")}>
                    <button
                      className="menu-item"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        navigate("/messages");
                      }}
                    >
                      <Icon name="message" size={15} />
                      {t("app.nav-messages")}
                    </button>
                    <button
                      className="menu-item"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        setProfileDialogOpen(true);
                      }}
                    >
                      <Icon name="edit" size={15} />
                      {t("app.edit-profile")}
                    </button>
                    <button
                      className="menu-item"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        void logout().then(() => navigate("/login", { replace: true }));
                      }}
                    >
                      <Icon name="arrow-left" size={15} />
                      {t("app.logout")}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </header>
      <main className="app-main">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<CatalogueView />} />
          <Route path="/project/:id" element={<WorkspaceView />} />
          <Route path="/hr/candidates" element={<HRSearchPage />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/share/:token" element={<SharePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {profileDialogOpen && user && <ProfileDialog user={user} onClose={() => setProfileDialogOpen(false)} />}
      {settingsOpen && <SettingsModal currentProjectId={current?.meta.id} />}
      <ShareDialog />
      <MoveToFolderDialog />
      <ConfirmDialog />
      <ToastContainer />
    </div>
  );
}
