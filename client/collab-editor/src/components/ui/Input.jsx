import { useId } from "react";

/** A labelled text field. The error (or hint) is read out with the field. */
function Input({ label, error, hint, id, type = "text", className = "", ...rest }) {
  const generated = useId();
  const fieldId = id || rest.name || generated;
  const noteId = `${fieldId}-note`;
  const note = error || hint;
  return (
    <div className={`cv-formfield ${className}`.trim()}>
      {label && <label htmlFor={fieldId}>{label}</label>}
      <input
        id={fieldId}
        type={type}
        className="cv-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? noteId : undefined}
        {...rest}
      />
      {note && (
        <span id={noteId} className={error ? "cv-field-error" : "cv-field-hint"}>
          {note}
        </span>
      )}
    </div>
  );
}

export default Input;
