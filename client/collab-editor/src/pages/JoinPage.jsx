import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import documentService from "../services/documentService";
import { EmptyState, LoadingState } from "../components/ui/States";
import { IconShare } from "../components/Icons";
import { tokenFromHash, PENDING_JOIN_KEY } from "../utils/shareLink";

// While someone signs in or registers, the invite waits in sessionStorage: this tab only, gone when it closes.

const readPending = () => {
  try {
    return sessionStorage.getItem(PENDING_JOIN_KEY) || "";
  } catch {
    return "";
  }
};
const writePending = (token) => {
  try {
    if (token) sessionStorage.setItem(PENDING_JOIN_KEY, token);
    else sessionStorage.removeItem(PENDING_JOIN_KEY);
  } catch {
    // Private mode: the person will have to open the link again after signing in. Nothing else breaks.
  }
};

/** Opens an invite link: /join#<token>. Signs in first if needed, then goes straight to the document. */
function JoinPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [problem, setProblem] = useState("");

  // Read once: the effect below clears both places, and the page must not forget the token while the request is running.
  const [token] = useState(() => tokenFromHash(window.location.hash) || readPending());

  useEffect(() => {
    if (loading || !user || !token) return;
    let cancelled = false;
    // Remove the secret from the address bar and from storage before using it once.
    writePending("");
    window.history.replaceState(null, "", "/join");
    documentService
      .redeemShareLink(token)
      .then((result) => {
        if (!cancelled) navigate(`/document/${result.documentId}`, { replace: true });
      })
      .catch((err) => {
        if (cancelled) return;
        setProblem(
          err.response?.data?.message ||
            (err.isRateLimited
              ? "Too many attempts. Try again in a few minutes."
              : "Could not open this link."),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [loading, user, token, navigate]);

  if (loading) return <LoadingState label="Loading..." />;
  if (!user && token) {
    writePending(token);
    return <Navigate to="/login" replace />;
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!token && !problem) {
    return (
      <Message title="This link is not complete">
        Ask the owner to send it again, then open it from the start.
      </Message>
    );
  }
  if (problem) return <Message title="This link did not work">{problem}</Message>;
  return <LoadingState label="Opening the document..." />;
}

function Message({ title, children }) {
  return (
    <div className="cv-page cv-page-form">
      <EmptyState
        icon={<IconShare />}
        title={title}
        actions={<Link to="/dashboard">Go to my documents</Link>}
      >
        {children}
      </EmptyState>
    </div>
  );
}

export default JoinPage;
