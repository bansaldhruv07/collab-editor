import Spinner from "./Spinner";

/**
 * The one button. `variant`: "primary" | "secondary" | "ghost" | "danger". While `loading` it keeps its label (so it
 * does not change width), shows a spinner and cannot be pressed twice.
 */
function Button({
  children,
  variant = "primary",
  size = "md",
  loading = false,
  fullWidth = false,
  disabled = false,
  type = "button",
  className = "",
  ...rest
}) {
  const classes = [
    "cv-btn",
    variant !== "secondary" && `cv-btn-${variant}`,
    size === "sm" && "cv-btn-sm",
    fullWidth && "cv-btn-block",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Spinner size={14} label="" />}
      {children}
    </button>
  );
}

export default Button;
