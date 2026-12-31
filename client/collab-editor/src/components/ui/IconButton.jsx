/**
 * A square button that shows only an icon. `label` is required: it is the accessible name and the tooltip.
 * `tipAlign="end"` keeps the tooltip on screen for buttons near the right edge.
 */
function IconButton({
  label,
  children,
  pressed,
  tipAlign = "center",
  tipSide = "bottom",
  variant = "outline",
  className = "",
  ...rest
}) {
  return (
    <button
      type="button"
      className={`cv-iconbtn${variant === "ghost" ? " cv-iconbtn-ghost" : ""} ${className}`.trim()}
      aria-label={label}
      aria-pressed={pressed}
      data-tip={label}
      data-tip-align={tipAlign}
      data-tip-side={tipSide}
      {...rest}
    >
      {children}
    </button>
  );
}

export default IconButton;
