import { useEffect, useState } from "react";
import Alert from "./ui/Alert";
import Button from "./ui/Button";

function RateLimitBanner({ retryAfter, onRetry }) {
  const [secondsLeft, setSecondsLeft] = useState(retryAfter || 60);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const timeDisplay = minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;

  return (
    <Alert type="warning">
      <strong>Too many requests.</strong>{" "}
      {secondsLeft > 0
        ? `Please wait ${timeDisplay} before trying again.`
        : "You can try again now."}{" "}
      {secondsLeft === 0 && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Alert>
  );
}

export default RateLimitBanner;
