import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import userService from "../services/userService";
import { useToast } from "../components/ui/Toast";
import Button from "../components/ui/Button";
import Input from "../components/ui/Input";
import Avatar from "../components/ui/Avatar";
function ProfilePage() {
  const { user, updateUser } = useAuth();
  const { addToast } = useToast();
  const [formData, setFormData] = useState({
    name: "",
    email: "",
  });
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});
  // The sign-in response has no join date; the profile endpoint does.
  const [joinedAt, setJoinedAt] = useState(user?.createdAt);
  useEffect(() => {
    let cancelled = false;
    userService
      .getProfile()
      .then((profile) => {
        if (!cancelled) setJoinedAt(profile.createdAt);
      })
      .catch(() => {
        // The line is simply left out; nothing else on the page depends on it.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (user) {
      setFormData({ name: user.name || "", email: user.email || "" });
    }
  }, [user]);
  const handleChange = (e) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    setErrors((prev) => ({ ...prev, [e.target.name]: "" }));
  };
  const validate = () => {
    const newErrors = {};
    if (!formData.name.trim()) newErrors.name = "Name is required";
    if (formData.name.trim().length < 2) newErrors.name = "Name must be at least 2 characters";
    if (!formData.email.trim()) newErrors.email = "Email is required";
    if (!/\S+@\S+\.\S+/.test(formData.email)) newErrors.email = "Invalid email format";
    return newErrors;
  };
  const handleSubmit = async (e) => {
    e.preventDefault();
    const validationErrors = validate();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }
    if (formData.name === user.name && formData.email === user.email) {
      addToast("No changes to save", "info");
      return;
    }
    try {
      setLoading(true);
      const updated = await userService.updateProfile({
        name: formData.name.trim(),
        email: formData.email.trim().toLowerCase(),
      });
      updateUser({ name: updated.name, email: updated.email });
      addToast("Profile updated successfully", "success");
    } catch (err) {
      addToast(err.response?.data?.message || "Failed to update profile", "error");
    } finally {
      setLoading(false);
    }
  };
  const memberSince = joinedAt
    ? new Date(joinedAt).toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
      })
    : "";
  return (
    <div className="cv-page cv-page-form">
      <header className="cv-pagehead">
        <div>
          <h1>Profile</h1>
          <p>Your name and email address</p>
        </div>
      </header>
      <section className="cv-card-panel cv-identity">
        <Avatar name={user?.name} size={72} />
        <div>
          <p>{user?.name}</p>
          {memberSince && <span className="cv-note">Member since {memberSince}</span>}
        </div>
      </section>
      <section className="cv-card-panel">
        <h2>Personal information</h2>
        <form onSubmit={handleSubmit} noValidate>
          <Input
            label="Full name"
            name="name"
            autoComplete="name"
            value={formData.name}
            onChange={handleChange}
            error={errors.name}
          />
          <Input
            label="Email address"
            name="email"
            type="email"
            autoComplete="email"
            value={formData.email}
            onChange={handleChange}
            error={errors.email}
          />
          <div className="cv-form-end">
            <Button type="submit" loading={loading}>
              Save changes
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
export default ProfilePage;
