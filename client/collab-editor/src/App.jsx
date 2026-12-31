import { lazy, Suspense, useState, useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { SocketProvider } from "./context/SocketContext";
import { ToastProvider } from "./components/ui/Toast";
import { ConfirmProvider } from "./components/ui/Confirm";
import ProtectedRoute from "./components/ProtectedRoute";
import JoinPage from "./pages/JoinPage";
import Layout from "./components/Layout";
import CommandPalette from "./components/CommandPalette";
import useKeyboardShortcut from "./hooks/useKeyboardShortcut";
import KeyboardShortcutsModal from "./components/KeyboardShortcutsModal";
const LoginPage = lazy(() => import("./pages/LoginPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const EditorPage = lazy(() => import("./pages/EditorPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const TrashPage = lazy(() => import("./pages/TrashPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const PlaygroundPage = lazy(() => import("./pages/PlaygroundPage"));
import ErrorBoundary from "./components/ErrorBoundary";
import OfflineBanner from "./components/OfflineBanner";
function PageLoader() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg-primary, #F9FAFB)",
      }}
    >
      <div
        style={{
          width: "36px",
          height: "36px",
          border: "3px solid var(--border-color, #E5E7EB)",
          borderTop: "3px solid var(--accent-primary, #4F46E5)",
          borderRadius: "50%",
          animation: "spin 0.8s linear infinite",
        }}
      />
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
function AppContent() {
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  useKeyboardShortcut("k", () => {
    setShowCommandPalette((prev) => !prev);
  });
  // The sidebar's search button opens the palette too.
  useEffect(() => {
    const open = () => setShowCommandPalette(true);
    window.addEventListener("converge:palette", open);
    return () => window.removeEventListener("converge:palette", open);
  }, []);
  useEffect(() => {
    const handleKeyDown = (e) => {
      const typing =
        e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName);
      if (e.key === "?" && !typing && !e.ctrlKey && !e.metaKey) {
        setShowShortcuts((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
  return (
    <>
      {showCommandPalette && <CommandPalette onClose={() => setShowCommandPalette(false)} />}
      {showShortcuts && <KeyboardShortcutsModal onClose={() => setShowShortcuts(false)} />}
    </>
  );
}
// The public front door: visitors see the landing page, signed-in people go straight to their documents.
function HomeRoute() {
  const { user, loading } = useAuth();
  if (loading) return <PageLoader />;
  return user ? <Navigate to="/dashboard" replace /> : <LandingPage />;
}
function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <SocketProvider>
          <ToastProvider>
            <ConfirmProvider>
              {}
              <ErrorBoundary fullPage>
                <BrowserRouter>
                  <AppContent />
                  <OfflineBanner />
                  <Layout>
                    <Suspense fallback={<PageLoader />}>
                      <Routes>
                        <Route path="/login" element={<LoginPage />} />
                        <Route path="/register" element={<RegisterPage />} />
                        <Route path="/join" element={<JoinPage />} />
                        <Route
                          path="/dashboard"
                          element={
                            <ProtectedRoute>
                              {}
                              <ErrorBoundary>
                                <DashboardPage />
                              </ErrorBoundary>
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/document/:id"
                          element={
                            <ProtectedRoute>
                              <ErrorBoundary>
                                <EditorPage />
                              </ErrorBoundary>
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/profile"
                          element={
                            <ProtectedRoute>
                              <ErrorBoundary>
                                <ProfilePage />
                              </ErrorBoundary>
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/settings"
                          element={
                            <ProtectedRoute>
                              <ErrorBoundary>
                                <SettingsPage />
                              </ErrorBoundary>
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/trash"
                          element={
                            <ProtectedRoute>
                              <ErrorBoundary>
                                <TrashPage />
                              </ErrorBoundary>
                            </ProtectedRoute>
                          }
                        />
                        <Route path="/playground" element={<PlaygroundPage />} />
                        <Route path="/" element={<HomeRoute />} />
                        <Route path="*" element={<NotFoundPage />} />
                      </Routes>
                    </Suspense>
                  </Layout>
                </BrowserRouter>
              </ErrorBoundary>
            </ConfirmProvider>
          </ToastProvider>
        </SocketProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
export default App;
