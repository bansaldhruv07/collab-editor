import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import NotificationBell from "./NotificationBell";
import Logo from "./Logo";
import {
  IconDocs,
  IconFlask,
  IconGear,
  IconLogout,
  IconMenu,
  IconMoon,
  IconPlus,
  IconSearch,
  IconStar,
  IconSun,
  IconTrash,
  IconUser,
  IconUsers,
} from "./Icons";
import "../styles/app.css";

const initials = (name) =>
  (name || "?")
    .split(" ")
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

// Pages that bring their own chrome: sign-in, the public front pages, and the editor (it has its own toolbar).
function hasOwnChrome(pathname, signedIn) {
  if (["/login", "/register", "/playground"].includes(pathname)) return true;
  if (pathname === "/" && !signedIn) return true;
  return pathname.startsWith("/document/");
}

function Layout({ children }) {
  const { user, logout } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuRef = useRef(null);

  // Close the drawer and menu whenever the page changes.
  useEffect(() => {
    setDrawerOpen(false);
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setDrawerOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  if (hasOwnChrome(location.pathname, Boolean(user))) return children;

  const view = new URLSearchParams(location.search).get("view") || "all";
  const onDashboard = location.pathname === "/dashboard";
  const items = [
    {
      to: "/dashboard",
      label: "All documents",
      icon: IconDocs,
      current: onDashboard && view === "all",
    },
    {
      to: "/dashboard?view=mine",
      label: "Mine",
      icon: IconUser,
      current: onDashboard && view === "mine",
    },
    {
      to: "/dashboard?view=shared",
      label: "Shared with me",
      icon: IconUsers,
      current: onDashboard && view === "shared",
    },
    {
      to: "/dashboard?view=starred",
      label: "Starred",
      icon: IconStar,
      current: onDashboard && view === "starred",
    },
    {
      to: "/trash",
      label: "Recycle bin",
      icon: IconTrash,
      current: location.pathname === "/trash",
    },
  ];
  const openPalette = () => window.dispatchEvent(new Event("converge:palette"));

  return (
    <div className="cv-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <div
        className={`cv-backdrop${drawerOpen ? " cv-open" : ""}`}
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />
      <aside className={`cv-sidebar${drawerOpen ? " cv-open" : ""}`} aria-label="Sidebar">
        <Link to="/dashboard" className="cv-brand" aria-label="Converge, home">
          <Logo />
          Converge
        </Link>

        <button type="button" className="cv-newbtn" onClick={() => navigate("/dashboard?new=1")}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <IconPlus /> New document
          </span>
        </button>

        <nav className="cv-nav" aria-label="Documents">
          <span className="cv-nav-label">Library</span>
          {items.map(({ to, label, icon: Icon, current }) => (
            <button
              key={to}
              type="button"
              className="cv-navlink"
              aria-current={current ? "page" : undefined}
              onClick={() => navigate(to)}
            >
              <Icon />
              {label}
            </button>
          ))}
          <span className="cv-nav-label">Explore</span>
          <button type="button" className="cv-navlink" onClick={() => navigate("/playground")}>
            <IconFlask />
            Network playground
          </button>
        </nav>

        <div className="cv-sidebar-foot" ref={menuRef}>
          {menuOpen && (
            <div className="cv-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => navigate("/profile")}>
                <IconUser /> Profile
              </button>
              <button type="button" role="menuitem" onClick={() => navigate("/settings")}>
                <IconGear /> Settings
              </button>
              <button
                type="button"
                role="menuitem"
                className="cv-danger"
                onClick={() => {
                  logout();
                  navigate("/login");
                }}
              >
                <IconLogout /> Sign out
              </button>
            </div>
          )}
          <button
            type="button"
            className="cv-usercard"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="cv-avatar" aria-hidden="true">
              {initials(user?.name)}
            </span>
            <span style={{ minWidth: 0 }}>
              <strong>{user?.name}</strong>
              <small>{user?.email}</small>
            </span>
          </button>
        </div>
      </aside>

      <div className="cv-main">
        <header className="cv-topbar">
          <button
            type="button"
            className="cv-iconbtn cv-hamburger"
            aria-label="Open the sidebar"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <IconMenu />
          </button>
          <button type="button" className="cv-search" onClick={openPalette}>
            <IconSearch width={16} height={16} />
            <span>Search or jump to...</span>
            <span className="cv-kbd" aria-hidden="true">
              Ctrl K
            </span>
          </button>
          <span className="cv-spacer" />
          <NotificationBell />
          <button
            type="button"
            className="cv-iconbtn"
            onClick={toggleTheme}
            aria-label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
            title={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
          >
            <span key={resolvedTheme} className="cv-theme-icon">
              {resolvedTheme === "dark" ? <IconSun /> : <IconMoon />}
            </span>
          </button>
        </header>
        <main id="main-content" key={location.pathname} className="page-enter">
          {children}
        </main>
      </div>
    </div>
  );
}

export default Layout;
