import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import userService from "../services/userService";
import { useToast } from "../components/ui/Toast";
import Button from "../components/ui/Button";
import Input from "../components/ui/Input";
import { IconMonitor, IconMoon, IconSun } from "../components/Icons";

const THEMES = [
  { id: "light", label: "Light", Icon: IconSun, desc: "Warm paper" },
  { id: "dark", label: "Dark", Icon: IconMoon, desc: "Easy on the eyes" },
  { id: "system", label: "System", Icon: IconMonitor, desc: "Follow this device" },
];
function SettingsPage() {
  const { logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordErrors, setPasswordErrors] = useState({});
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const handlePasswordChange = (e) => {
    setPasswordForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    setPasswordErrors((prev) => ({ ...prev, [e.target.name]: "" }));
  };
  const validatePassword = () => {
    const errors = {};
    if (!passwordForm.currentPassword) {
      errors.currentPassword = "Current password is required";
    }
    if (!passwordForm.newPassword) {
      errors.newPassword = "New password is required";
    } else if (passwordForm.newPassword.length < 6) {
      errors.newPassword = "Password must be at least 6 characters";
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      errors.confirmPassword = "Passwords do not match";
    }
    return errors;
  };
  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    const errors = validatePassword();
    if (Object.keys(errors).length > 0) {
      setPasswordErrors(errors);
      return;
    }
    try {
      setPasswordLoading(true);
      await userService.changePassword(passwordForm.currentPassword, passwordForm.newPassword);
      addToast("Password changed successfully", "success");
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    } catch (err) {
      addToast(err.response?.data?.message || "Failed to change password", "error");
    } finally {
      setPasswordLoading(false);
    }
  };
  const handleDeleteAccount = async () => {
    if (!deletePassword) {
      addToast("Please enter your password to confirm", "error");
      return;
    }
    try {
      setDeleteLoading(true);
      await userService.deleteAccount(deletePassword);
      logout();
      navigate("/login");
      addToast("Account deleted successfully", "success");
    } catch (err) {
      addToast(err.response?.data?.message || "Failed to delete account", "error");
    } finally {
      setDeleteLoading(false);
    }
  };
  return (
    <div className="cv-page cv-page-form">
      <header className="cv-pagehead">
        <div>
          <h1>Settings</h1>
          <p>Appearance and security for your account</p>
        </div>
      </header>

      <section className="cv-card-panel">
        <h2>Appearance</h2>
        <p className="cv-note">Choose how Converge looks on this device</p>
        <fieldset className="cv-choices" aria-label="Theme">
          {THEMES.map(({ id, label, Icon, desc }) => (
            <label key={id} className="cv-choice">
              <input
                type="radio"
                name="theme"
                checked={theme === id}
                onChange={() => setTheme(id)}
              />
              <Icon width={22} height={22} />
              <strong>{label}</strong>
              <span>{desc}</span>
            </label>
          ))}
        </fieldset>
      </section>

      <section className="cv-card-panel">
        <h2>Change password</h2>
        <p className="cv-note">Use a strong password with at least 6 characters</p>
        <form onSubmit={handlePasswordSubmit} noValidate>
          <Input
            label="Current password"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            value={passwordForm.currentPassword}
            onChange={handlePasswordChange}
            error={passwordErrors.currentPassword}
          />
          <Input
            label="New password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            value={passwordForm.newPassword}
            onChange={handlePasswordChange}
            hint="At least 6 characters"
            error={passwordErrors.newPassword}
          />
          <Input
            label="Confirm new password"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={passwordForm.confirmPassword}
            onChange={handlePasswordChange}
            error={passwordErrors.confirmPassword}
          />
          <div className="cv-form-end">
            <Button type="submit" loading={passwordLoading}>
              Update password
            </Button>
          </div>
        </form>
      </section>

      <section className="cv-card-panel cv-card-danger">
        <h2>Danger zone</h2>
        <p className="cv-note">
          Permanently delete your account and all your documents. This cannot be undone.
        </p>
        {!showDeleteConfirm ? (
          <Button variant="danger" onClick={() => setShowDeleteConfirm(true)}>
            Delete my account
          </Button>
        ) : (
          <div>
            <p className="cv-danger-text">
              Are you absolutely sure? Enter your password to confirm deletion.
            </p>
            <Input
              label="Your password"
              type="password"
              name="deletePassword"
              autoComplete="current-password"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
            />
            <div className="cv-row-form">
              <Button
                variant="secondary"
                onClick={() => {
                  setShowDeleteConfirm(false);
                  setDeletePassword("");
                }}
              >
                Cancel
              </Button>
              <Button variant="danger" loading={deleteLoading} onClick={handleDeleteAccount}>
                Yes, delete my account
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
export default SettingsPage;
