import { createContext, useCallback, useContext, useRef, useState } from "react";
import Button from "./Button";
import Dialog from "./Dialog";

const ConfirmContext = createContext(null);

/**
 * `const confirm = useConfirm(); if (!(await confirm({ title, message, confirmLabel, danger }))) return;`
 * Replaces window.confirm with a dialog that looks like the app and says what the button will do.
 */
export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const resolveRef = useRef(null);

  const confirm = useCallback((options) => {
    resolveRef.current?.(false); // a second question replaces an unanswered one
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      setRequest(options);
    });
  }, []);

  const answer = (value) => {
    resolveRef.current?.(value);
    resolveRef.current = null;
    setRequest(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <Dialog
          alert
          size="sm"
          title={request.title}
          description={request.message}
          onClose={() => answer(false)}
          footer={
            <>
              {/* The safe choice gets the focus, so a stray Enter destroys nothing. */}
              <Button variant="secondary" data-autofocus onClick={() => answer(false)}>
                Cancel
              </Button>
              <Button variant={request.danger ? "danger" : "primary"} onClick={() => answer(true)}>
                {request.confirmLabel || "Continue"}
              </Button>
            </>
          }
        />
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm must be used within a ConfirmProvider");
  return confirm;
}
