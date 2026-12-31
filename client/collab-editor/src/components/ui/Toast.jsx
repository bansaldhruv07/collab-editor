import { useState, createContext, useContext, useCallback, useRef } from "react";
import { IconAlert, IconCheck, IconInfo } from "../Icons";

const ToastContext = createContext();
const ICONS = { success: IconCheck, error: IconAlert, info: IconInfo };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(1);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    (message, type = "success", duration = 3000) => {
      const id = nextId.current++;
      setToasts((prev) => [...prev.slice(-3), { id, message, type, duration }]);
      setTimeout(() => removeToast(id), duration);
    },
    [removeToast],
  );

  return (
    <ToastContext.Provider value={{ addToast }}>
      {children}
      <div className="cv-toasts" role="status" aria-live="polite">
        {toasts.map((toast) => {
          const Icon = ICONS[toast.type] ?? IconInfo;
          return (
            <div
              key={toast.id}
              className={`cv-toast cv-toast-${toast.type}`}
              style={{ "--toast-ms": `${String(toast.duration)}ms` }}
              onClick={() => removeToast(toast.id)}
            >
              <span className="cv-toast-icon" aria-hidden="true">
                <Icon width={14} height={14} />
              </span>
              <span className="cv-toast-text">{toast.message}</span>
              <span className="cv-toast-bar" aria-hidden="true" />
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
