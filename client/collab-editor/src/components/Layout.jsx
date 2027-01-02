import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import NotificationBell from "./NotificationBell";
import Logo from "./Logo";
import SidebarFolders from "./folders/SidebarFolders";
import Avatar from "./ui/Avatar";
import IconButton from "./ui/IconButton";
import Menu from "./ui/Menu";
import {
  IconArchive,
  IconClock,
  IconDocs,
  IconFlask,
  IconGear,
  IconLogout,
  IconMenu,
  IconMoon,
  IconPlus,
  IconSearch,
  IconSidebar,
  IconStar,
  IconSun,
  IconTrash,
  IconUser,
  IconUsers,
} from "./Icons";
import "../styles/app.css";

const COLLAPSED_KEY = "converge.sidebar";
const readCollapsed = () => {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "collapsed";
  } catch {
    return false;
  }
};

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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);

  // Close the drawer whenever the page changes.
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(COLLAPSED_KEY, collapsed ? "open" : "collapsed");
    } catch {
      // not remembered, still works
    }
  };

  if (hasOwnChrome(location.pathname, Boolean(user))) return children;

  const params = new URLSearchParams(location.search);
  const onDashboard = location.pathname === "/dashboard";
  const folderId = onDashboard ? params.get("folder") : null;
  // Inside a folder, none of the library views is the current one.
  const view = folderId ? null : params.get("view") || "all";
  const newDocumentPath = folderId ? `/dashboard?folder=${folderId}&new=1` : "/dashboard?new=1";
  const items = [
    {
      to: "/dashboard",
      label: "All documents",
      icon: IconDocs,
      current: onDashboard && view === "all",
    },
    {
      to: "/dashboard?view=recent",
      label: "Recent",
      icon: IconClock,
      current: onDashboard && view === "recent",
    },
    {
      to: "/dashboard?view=starred",
      label: "Starred",
      icon: IconStar,
      current: onDashboard && view === "starred",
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
      to: "/dashboard?view=archived",
      label: "Archive",
      icon: IconArchive,
      current: onDashboard && view === "archived",
    },
    {
      to: "/trash",
      label: "Recycle bin",
      icon: IconTrash,
      current: location.pathname === "/trash",
    },
  ];
  const tip = (label) => (collapsed ? { "data-tip": label, "data-tip-side": "right" } : {});
  const openPalette = () => window.dispatchEvent(new Event("converge:palette"));

  return (
    <div className={`cv-shell${collapsed ? " cv-collapsed" : ""}`}>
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
          <span className="cv-sidebar-text">Converge</span>
        </Link>

        <button
          type="button"
          className="cv-newbtn"
          onClick={() => navigate(newDocumentPath)}
          {...tip("New document")}
        >
          <IconPlus />
          <span className="cv-sidebar-text">New document</span>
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
              {...tip(label)}
            >
              <Icon />
              <span className="cv-sidebar-text">{label}</span>
            </button>
          ))}
          <SidebarFolders activeId={folderId} />
          <span className="cv-nav-label">Explore</span>
          <button
            type="button"
            className="cv-navlink"
            onClick={() => navigate("/playground")}
            {...tip("Network playground")}
          >
            <IconFlask />
            <span className="cv-sidebar-text">Network playground</span>
          </button>
        </nav>

        <div className="cv-sidebar-foot">
          <Menu
            label="Account"
            side="top"
            align="stretch"
            items={[
              { label: "Profile", icon: <IconUser />, onSelect: () => navigate("/profile") },
              { label: "Settings", icon: <IconGear />, onSelect: () => navigate("/settings") },
              {
                label: "Sign out",
                icon: <IconLogout />,
                danger: true,
                onSelect: () => {
                  logout();
                  navigate("/login");
                },
              },
            ]}
            trigger={(props) => (
              <button {...props} className="cv-usercard">
                <Avatar name={user?.name} />
                <span className="cv-sidebar-text">
                  <strong>{user?.name}</strong>
                  <small>{user?.email}</small>
                </span>
              </button>
            )}
          />
        </div>
      </aside>

      <div className="cv-main">
        <header className="cv-topbar">
          <IconButton
            className="cv-hamburger"
            label="Open the sidebar"
            tipAlign="start"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <IconMenu />
          </IconButton>
          <IconButton
            className="cv-collapse"
            label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
            variant="ghost"
            tipAlign="start"
            onClick={toggleCollapsed}
          >
            <IconSidebar />
          </IconButton>
          <button type="button" className="cv-search" onClick={openPalette}>
            <IconSearch width={16} height={16} />
            <span>Search or jump to...</span>
            <span className="cv-kbd" aria-hidden="true">
              Ctrl K
            </span>
          </button>
          <span className="cv-spacer" />
          <NotificationBell />
          <IconButton
            label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
            tipAlign="end"
            onClick={toggleTheme}
          >
            <span key={resolvedTheme} className="cv-theme-icon">
              {resolvedTheme === "dark" ? <IconSun /> : <IconMoon />}
            </span>
          </IconButton>
        </header>
        <main id="main-content" key={location.pathname} className="page-enter">
          {children}
        </main>
      </div>
    </div>
  );
}

export default Layout;
