import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Button from "../components/ui/Button";
import { EmptyState } from "../components/ui/States";
import { IconSearch } from "../components/Icons";

function NotFoundPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [countdown, setCountdown] = useState(10);

  useEffect(() => {
    if (countdown <= 0) {
      navigate("/dashboard");
      return undefined;
    }
    const timer = setTimeout(() => setCountdown((prev) => prev - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown, navigate]);

  return (
    <div className="cv-page cv-page-form">
      <EmptyState
        icon={<IconSearch />}
        title="Page not found"
        actions={
          <>
            <Button onClick={() => navigate("/dashboard")}>Go to dashboard</Button>
            <Button variant="secondary" onClick={() => navigate(-1)}>
              Go back
            </Button>
          </>
        }
      >
        The page <code>{location.pathname}</code> doesn&apos;t exist or has been moved. Redirecting
        to the dashboard in {countdown}s.
      </EmptyState>
    </div>
  );
}

export default NotFoundPage;
