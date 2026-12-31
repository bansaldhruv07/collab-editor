import Button from "./Button";
import Spinner from "./Spinner";
import { IconAlert } from "../Icons";

/** Nothing to show yet, and what can be done about it. */
export function EmptyState({ icon, title, children, actions, compact = false }) {
  return (
    <div className={`cv-state${compact ? " cv-state-compact" : ""} anim-fade`}>
      {icon && <span className="cv-state-icon">{icon}</span>}
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {actions && <div className="cv-actions">{actions}</div>}
    </div>
  );
}

/** Something failed. Offers a retry when the caller can do one. */
export function ErrorState({
  title = "Something went wrong",
  children,
  onRetry,
  actions,
  compact,
}) {
  return (
    <div className={`cv-state cv-state-error${compact ? " cv-state-compact" : ""}`} role="alert">
      <span className="cv-state-icon">
        <IconAlert width={24} height={24} />
      </span>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {(onRetry || actions) && (
        <div className="cv-actions">
          {onRetry && <Button onClick={onRetry}>Try again</Button>}
          {actions}
        </div>
      )}
    </div>
  );
}

export function LoadingState({ label = "Loading" }) {
  return (
    <div className="cv-state cv-state-compact" role="status">
      <Spinner size={24} label="" />
      <p>{label}</p>
    </div>
  );
}
