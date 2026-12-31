import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { hasPendingJoin } from "../utils/shareLink";
import { useAuth } from "../context/AuthContext";
import Input from "../components/ui/Input";
import Button from "../components/ui/Button";
import Alert from "../components/ui/Alert";
import AuthCard from "../components/AuthCard";
import RateLimitBanner from "../components/RateLimitBanner";
function LoginPage() {
  const [formData, setFormData] = useState({
    email: "",
    password: "",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [rateLimitSeconds, setRateLimitSeconds] = useState(0);
  const { login } = useAuth();
  const navigate = useNavigate();
  const handleChange = (e) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
    setError("");
  };
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.email || !formData.password) {
      return setError("Email and password are required");
    }
    try {
      setLoading(true);
      await login(formData.email, formData.password);
      navigate(hasPendingJoin() ? "/join" : "/dashboard");
    } catch (err) {
      if (err.isRateLimited) {
        setRateLimitSeconds(err.retryAfter || 60);
        setError("");
      } else {
        setError(err.response?.data?.message || "Login failed");
      }
    } finally {
      setLoading(false);
    }
  };
  return (
    <AuthCard
      title="Welcome back"
      subtitle="Sign in to your collaborative workspace"
      footer={
        <>
          Don't have an account? <Link to="/register">Create one</Link>
        </>
      }
    >
      <Alert message={error} />
      {rateLimitSeconds > 0 && (
        <RateLimitBanner retryAfter={rateLimitSeconds} onRetry={() => setRateLimitSeconds(0)} />
      )}
      <form onSubmit={handleSubmit} noValidate>
        <Input
          label="Email address"
          name="email"
          type="email"
          autoComplete="email"
          value={formData.email}
          onChange={handleChange}
          placeholder="john@example.com"
        />
        <Input
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={formData.password}
          onChange={handleChange}
        />
        <Button type="submit" loading={loading} fullWidth>
          Sign in
        </Button>
      </form>
    </AuthCard>
  );
}
export default LoginPage;
