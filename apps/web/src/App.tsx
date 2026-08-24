import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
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
import ErrorBoundary from "./components/ErrorBoundary";
import { Badge, Logo } from "@cvgood/ui";
import { setUnauthorizedHandler } from "./api/client";
import { useStore } from "./store/useStore";
import { t, useLocale } from "./i18n";

/** Global shell: auth guard, header with role-aware nav, routes, modals. */
export default function App() {
  const user = useStore((s) => s.user);
  const authLoaded = useStore((s) => s.authLoaded);
  const loadMe = useStore((s) => s.loadMe);
  const logout = useStore((s) => s.logout);
  const conversations = useStore((s) => s.conversations);
  const loadConversations = useStore((s) => s.loadConversations);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const current = useStore((s) => s.current);
  const location = useLocation();
  const navigate = useNavigate();

  /* Dropdown menu under the user chip and the profile dialog are separate:
     clicking the avatar only toggles the menu — the dialog opens via the
     "Edit profile" item. */
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);

  /* Re-render the whole tree when the UI language changes so every `t()` call
     below re-evaluates. The subscription lives here (not in each component)
     because App constructs its JSX inline: each render produces fresh element
     references, so the locale change cascades through the entire app. Must
     stay above the early returns (Rules of Hooks). */
  useLocale();

  /* Restore the session on first load. */
  useEffect(() => {
    void loadMe();
  }, [loadMe]);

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

  const unreadTotal = useMemo(() => conversations.reduce((acc, c) => acc + c.unread, 0), [conversations]);
  const isHr = user?.role === "hr" || user?.role === "admin";
  const onLogin = location.pathname === "/login";

  if (!authLoaded) {
    return (
      <div className="pane-empty app-loading">
        <p>{t("Loading…")}</p>
      </div>
    );
  }

  /* Authentication gate: every page except /login requires a session. */
  if (!user && !onLogin) {
    return <Navigate to="/login" replace />;
  }
  if (user && onLogin) {
    return <Navigate to="/" replace />;
  }

  return (
    <ErrorBoundary>
      <div className="app">
      <header className="app-header">
        <Link to="/" className="app-brand">
          <Logo size={22} />
          <span>CVgood</span>
        </Link>
        <span className="app-tagline">{t("Document workspace")}</span>
        {user && (
          <nav className="app-nav">
            <Link to="/" className="nav-link">
              {t("Catalogue")}
            </Link>
            {isHr && (
              <Link to="/hr/candidates" className="nav-link">
                {t("HR search")}
              </Link>
            )}
            <Link to="/messages" className="nav-link">
              {t("Messages")}
              {unreadTotal > 0 && <span className="badge badge-unread">{unreadTotal}</span>}
            </Link>
          </nav>
        )}
        <ThemeMenu />
        <LanguageMenu />
        {user && (
          <div className="user-menu">
            <button className="user-chip" onClick={() => setMenuOpen((v) => !v)} title={t("Account")}>
              <span className="user-name">{user.name}</span>
              <Badge variant="role" role={user.role}>
                {user.role}
              </Badge>
            </button>
            {menuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
                <div className="menu menu-right">
                  <button
                    className="menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      navigate("/messages");
                    }}
                  >
                    {t("Messages")}
                  </button>
                  <button
                    className="menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setProfileDialogOpen(true);
                    }}
                  >
                    {t("Edit profile")}
                  </button>
                  <button
                    className="menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      void logout().then(() => navigate("/login", { replace: true }));
                    }}
                  >
                    {t("Log out")}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </header>
      <main className="app-main">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<CatalogueView />} />
          <Route path="/project/:id" element={<WorkspaceView />} />
          <Route path="/hr/candidates" element={<HRSearchPage />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {profileDialogOpen && user && <ProfileDialog user={user} onClose={() => setProfileDialogOpen(false)} />}
      {settingsOpen && <SettingsModal currentProjectId={current?.meta.id} />}
      <ConfirmDialog />
      <ToastContainer />
      </div>
    </ErrorBoundary>
  );
}
