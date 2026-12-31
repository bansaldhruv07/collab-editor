import { useEffect, useRef, useState } from "react";
import { IconCheck, IconWifiOff } from "./Icons";

/** Says when the browser has lost its network, and that it is back. */
function OfflineBanner() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [showReconnected, setShowReconnected] = useState(false);
  const wasOfflineRef = useRef(!navigator.onLine);

  useEffect(() => {
    let timer = 0;
    const handleOnline = () => {
      setIsOnline(true);
      if (!wasOfflineRef.current) return;
      wasOfflineRef.current = false;
      setShowReconnected(true);
      timer = window.setTimeout(() => setShowReconnected(false), 3000);
    };
    const handleOffline = () => {
      window.clearTimeout(timer);
      wasOfflineRef.current = true;
      setIsOnline(false);
      setShowReconnected(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  if (isOnline && !showReconnected) return null;
  return (
    <div className={`cv-netbanner ${isOnline ? "cv-netbanner-back" : ""}`} role="status">
      {isOnline ? (
        <>
          <IconCheck width={15} height={15} />
          Back online. Your changes are syncing.
        </>
      ) : (
        <>
          <IconWifiOff width={15} height={15} />
          You&apos;re offline. Changes will sync when you reconnect.
        </>
      )}
    </div>
  );
}
export default OfflineBanner;
