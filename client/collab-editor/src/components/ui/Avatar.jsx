import { initials } from "../../utils/initials";

/** A person as a coloured circle with their initials. Decorative unless given a `title`. */
function Avatar({ name, color, size = 30, title, className = "" }) {
  return (
    <span
      className={`cv-avatar ${className}`.trim()}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.4)),
        ...(color ? { background: color } : null),
      }}
      title={title}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {initials(name)}
    </span>
  );
}

export default Avatar;
