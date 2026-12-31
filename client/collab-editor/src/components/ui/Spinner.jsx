/** `label` is announced to screen readers; pass "" when the text beside it already says what is happening. */
function Spinner({ size = 20, label = "Loading" }) {
  return (
    <span
      className="cv-spinner"
      role={label ? "status" : undefined}
      aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }}
    >
      {label && <span className="cv-sr-only">{label}</span>}
    </span>
  );
}

export default Spinner;
