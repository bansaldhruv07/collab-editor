/** A native select (the platform's own keyboard and touch behaviour) in the app's style. */
function Select({ options, className = "", size = "md", ...rest }) {
  return (
    <select
      className={`cv-select${size === "sm" ? " cv-select-sm" : ""} ${className}`.trim()}
      {...rest}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export default Select;
